#!/usr/bin/env python3
"""Read-only health checks for proposal routing, recovery and merge-gate coverage."""
from __future__ import annotations

import argparse
from dataclasses import dataclass, field as datafield
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import urlencode

try:
    from .assign_proposal_reviewers import Router, human_requested, history_owners
    from .proposal_reconciliation import read_reconciliation_snapshots
    from .review_identity import can_self_review, is_automated_reviewer
    from .sync_proposals import GitHub, labels, open_review_snapshots, track
except ImportError:
    from assign_proposal_reviewers import Router, human_requested, history_owners
    from proposal_reconciliation import read_reconciliation_snapshots
    from review_identity import can_self_review, is_automated_reviewer
    from sync_proposals import GitHub, labels, open_review_snapshots, track

ROOT = Path(__file__).resolve().parents[1]
TARGET_WORKFLOWS = ("assign-proposal-reviewers.yml", "proposal-lifecycle.yml")


class ReadOnlyGitHub(GitHub):
    def request(self, path, method="GET", data=None):
        # The shared bulk readers use fixed GraphQL queries, never mutations.
        query = (data or {}).get("query", "")
        graphql_read = (path == "/graphql" and method == "POST"
                        and re.match(r"^\s*query\b", query)
                        and not re.search(r"\bmutation\b", query))
        if method not in {"GET", "HEAD"} and not graphql_read:
            raise ValueError("The health checker cannot write to GitHub")
        return super().request(path, method, data)


def instant(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("Health timestamps must include a UTC offset")
    return parsed.astimezone(timezone.utc)


def iso(value):
    return value.isoformat().replace("+00:00", "Z")


@dataclass
class Options:
    branch: str = "main"
    since: datetime | None = None
    lookback_hours: float = 24
    grace_hours: float = 8
    recovery_hours: dict = datafield(default_factory=lambda: {
        "assign-proposal-reviewers.yml": 18,
        "proposal-lifecycle.yml": 8,
        "sync-proposals.yml": 4,
    })


def attempt_time(run):
    return instant(run.get("run_started_at") or run["created_at"])


def startup_incidents(runs, workflow, now, options):
    """Keep incidents visible, but a later success of the same event resolves them."""
    cutoff = now - timedelta(hours=options.lookback_hours)
    if options.since:
        cutoff = max(cutoff, options.since)
    relevant = [r for r in runs if r.get("event") == "pull_request_target"
                and attempt_time(r) >= cutoff]
    # Repeated failures of one head are one incident. Keep the failed run in
    # the artifact after a later success; successful reruns are not new alerts.
    latest = {}
    for run in relevant:
        if run.get("conclusion") != "startup_failure":
            continue
        key = (run.get("head_sha"), run["event"])
        rank = (attempt_time(run), run.get("run_attempt", 1), run["id"])
        if key not in latest or rank > latest[key][0]:
            latest[key] = (rank, run)
    successes = [r for r in relevant if r.get("conclusion") == "success"]
    recovered_at = max((attempt_time(r) for r in successes), default=None)
    incidents = []
    for _, run in latest.values():
        resolved = recovered_at is not None and recovered_at > attempt_time(run)
        incidents.append({"workflow": workflow, "event": run["event"],
            "head_sha": run.get("head_sha"), "run_id": run["id"],
            "at": iso(attempt_time(run)), "url": run.get("html_url"),
            "resolved": resolved, "recovered_at": iso(recovered_at) if resolved else None})
    return sorted(incidents, key=lambda r: (r["at"], r["run_id"]))


def workflow_runs(api, workflow, **params):
    query = urlencode({"per_page": 100, **params})
    result = api.request(f"/repos/{api.repository}/actions/workflows/{workflow}/runs?{query}")
    runs = result.get("workflow_runs")
    if not isinstance(runs, list):
        raise ValueError("Incomplete GitHub workflow-run response")
    return runs


def check_workflows(api, report, now, options):
    for workflow in TARGET_WORKFLOWS:
        # Bounded recent sample is sufficient to identify current trigger failures;
        # dispatch/schedule success must never conceal a broken target trigger.
        runs = workflow_runs(api, workflow, event="pull_request_target")
        incidents = startup_incidents(runs, workflow, now, options)
        report["startup_incidents"].extend(incidents)
        active = [r for r in incidents if not r["resolved"]]
        if active:
            report["findings"].append({"code": "target_startup_failure", "workflow": workflow,
                "message": f"{workflow}: {len(active)} recent head(s) have startup failures without a later target-event success",
                "url": active[-1]["url"]})
    for workflow, hours in options.recovery_hours.items():
        successes = []
        index = workflow == "sync-proposals.yml"
        events = (None,) if index else ("schedule", "workflow_dispatch")
        for event in events:
            params = {"event": event} if event else {}
            successes.extend(workflow_runs(api, workflow, **params, status="success",
                                           branch=options.branch, per_page=1))
        successes = [r for r in successes if r.get("conclusion") == "success"
                     and r.get("event") in ({"schedule", "workflow_dispatch", "workflow_run", "push"}
                                            if index else {"schedule", "workflow_dispatch"})
                     and r.get("head_branch") == options.branch]
        last = max(successes, key=lambda r: instant(r.get("updated_at") or r["created_at"]), default=None)
        finished = instant(last.get("updated_at") or last["created_at"]) if last else None
        report["recovery"].append({"workflow": workflow, "max_age_hours": hours,
            "last_success": iso(finished) if finished else None, "url": last.get("html_url") if last else None})
        if finished is None or now - finished > timedelta(hours=hours):
            purpose = "index synchronization" if index else "scheduled/manual recovery"
            report["findings"].append({"code": "recovery_stale", "workflow": workflow,
                "message": f"{workflow}: no successful default-branch {purpose} within {hours:g} hours"})


def check_proposals(api, rules, report, now, options):
    pulls = [p for p in api.pages(f"/repos/{api.repository}/pulls", state="open", base=options.branch)
             if p.get("state") == "open"]
    report["open_pr_count"] = len(pulls)
    report["proposal_count"] = sum(bool(track(p)) for p in pulls)
    # Full same-head PR sets go to the bulk reader even when some are in grace.
    snapshots = read_reconciliation_snapshots(api, pulls, rules)
    router = Router(api, rules, options.branch)
    candidates = []
    for pr in pulls:
        n, user = pr["number"], pr["user"]
        url = f"https://github.com/{api.repository}/pull/{n}"
        # updated_at is deliberately conservative: a recent head/ready-state
        # change gets recovery time, even when the PR itself is old.
        changed = instant(pr.get("updated_at") or pr["created_at"])
        if pr.get("draft") or now - changed < timedelta(hours=options.grace_hours):
            report["observations"].append({"pr": n, "reason": "draft_or_recent_activity"})
            continue
        snapshot = snapshots.get(pr["head"]["sha"])
        if snapshot is None:
            raise ValueError(f"Incomplete current-head gate snapshot for PR #{n}")
        # Lifecycle writes a paired StatusContext and CheckRun. A partial write
        # must not look healthy, especially a stale success beside a pending check.
        check, status = snapshot.get("check"), snapshot.get("status")
        missing = []
        if check is None:
            missing.append("trusted CheckRun")
        if status is None:
            missing.append("StatusContext")
        if missing:
            report["findings"].append({"code": "gate_missing", "pr": n, "url": url,
                "missing_components": missing,
                "message": f"#{n}: current head lacks contribution-ready {' and '.join(missing)}"})
        else:
            expected = "success" if (check.get("status") == "completed"
                                     and check.get("conclusion") == "success") else "pending"
            if status.get("state") != expected:
                report["findings"].append({"code": "gate_inconsistent", "pr": n, "url": url,
                    "message": f"#{n}: contribution-ready status is {status.get('state')}, but its check requires {expected}"})
        if not track(pr):
            continue
        if human_requested(pr) or pr.get("requested_teams"):
            continue
        if can_self_review(user["login"], user.get("id"), rules):
            report["observations"].append({"pr": n, "reason": "owner_managed"})
            continue
        if rules["routing"]["manual_label"] in labels(pr):
            report["observations"].append({"pr": n, "reason": "manual_routing"})
            continue
        candidates.append(pr)
    reviews = open_review_snapshots(api, candidates)
    for pr in candidates:
        n, kind = pr["number"], track(pr)
        rows = reviews.get(n)
        if rows is None:
            rows = list(api.pages(f"/repos/{api.repository}/pulls/{n}/reviews"))
        if (history_owners(pr, [], rows, rules["reviewers"][kind])
                or any(r.get("state") in {"APPROVED", "CHANGES_REQUESTED", "COMMENTED"}
                       and not is_automated_reviewer(r.get("user")) for r in rows)):
            continue
        # Preserve human/team request history, including explicit removals.
        events = list(api.pages(f"/repos/{api.repository}/issues/{n}/timeline"))
        router.history_cache[n] = (events, rows)
        if router.established(pr):
            continue
        try:
            router.metadata(pr)
        except (ValueError, UnicodeError) as error:
            report["observations"].append({"pr": n, "reason": "proposal_metadata", "detail": str(error)})
            continue
        report["findings"].append({"code": "reviewer_missing", "pr": n,
            "message": f"#{n}: eligible proposal has no human reviewer or preserved routing history",
            "url": f"https://github.com/{api.repository}/pull/{n}"})


def new_report(repository, now):
    return {"repository": repository, "checked_at": iso(now), "complete": False,
            "findings": [], "observations": [], "startup_incidents": [], "recovery": []}


def summary(report):
    lines = ["## Proposal automation health", "", f"Checked at {report['checked_at']}. Read-only; no proposals are approved or merged.", "",
             f"Complete: {report['complete']}. Findings: {len(report['findings'])}. Open PRs: {report.get('open_pr_count', 'not checked')}; proposals: {report.get('proposal_count', 'not checked')}.", ""]
    for finding in report["findings"]:
        message = finding["message"].replace("\n", " ")
        lines.append(f"- **{finding['code']}**: {message}" + (f" ([details]({finding['url']}))" if finding.get("url") else ""))
    if not report["findings"]:
        lines.append("No automation health issues found. Pending design/implementation gates are expected.")
    lines += ["", "Recent startup incidents (including resolved incidents) and exceptions are retained in the JSON artifact."]
    return "\n".join(lines) + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repository", default=os.environ.get("GITHUB_REPOSITORY", "MatrAIx-ai/Personal-Agents-Last-Exam"))
    parser.add_argument("--branch", default="main")
    parser.add_argument("--since", default=os.environ.get("PALE_HEALTH_SINCE", ""), help="Optional UTC-offset incident cutoff after a repair")
    parser.add_argument("--grace-hours", type=float, default=8)
    parser.add_argument("--lookback-hours", type=float, default=24)
    parser.add_argument("--routing-recovery-hours", type=float, default=18)
    parser.add_argument("--lifecycle-recovery-hours", type=float, default=8)
    parser.add_argument("--index-recovery-hours", type=float, default=4)
    parser.add_argument("--output", type=Path, default=Path("proposal-automation-health.json"))
    args = parser.parse_args(argv)
    values = [args.grace_hours, args.lookback_hours, args.routing_recovery_hours, args.lifecycle_recovery_hours, args.index_recovery_hours]
    if any(not 0 < value < float("inf") for value in values):
        parser.error("Health intervals must be positive finite hours")
    now = datetime.now(timezone.utc)
    report = new_report(args.repository, now)
    try:
        options = Options(branch=args.branch, since=instant(args.since) if args.since else None,
            grace_hours=args.grace_hours, lookback_hours=args.lookback_hours, recovery_hours={
                "assign-proposal-reviewers.yml": args.routing_recovery_hours,
                "proposal-lifecycle.yml": args.lifecycle_recovery_hours,
                "sync-proposals.yml": args.index_recovery_hours})
        if options.since and options.since > now:
            raise ValueError("Incident cutoff must not be in the future")
        rules = json.loads((ROOT / ".github/review-policy.json").read_text())
        api = ReadOnlyGitHub(args.repository, os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN"))
        check_workflows(api, report, now, options)
        check_proposals(api, rules, report, now, options)
        report["complete"] = True
    except Exception as error:
        report["findings"].append({"code": "inspection_incomplete", "message": f"{type(error).__name__}: {error}"})
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n")
    rendered = summary(report)
    print(rendered)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as output:
            output.write(rendered)
    return 1 if report["findings"] else 0


if __name__ == "__main__":
    sys.exit(main())
