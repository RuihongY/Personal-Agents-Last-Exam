"""Read trusted gate audit records and fairly select scheduled reconciliation.

The existing commit-bound check is the durable record. No cache or writable
branch is required, and a failed attempt never counts as a successful audit.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import re
from urllib.parse import urlencode

MARKER = "<!-- pale-reconciliation:v1 "
SHA = re.compile(r"^[0-9a-f]{40}$")
DEFAULT_HEAD_LIMIT = 40

GATE_QUERY = """query ProposalGateAudits($ids: [ID!]!, $app: Int!, $gate: String!) {
  nodes(ids: $ids) {
    ... on PullRequest {
      id number headRefOid repository { nameWithOwner }
      commits(last: 1) {
        nodes { commit { oid repository { nameWithOwner }
          status { contexts { context state targetUrl createdAt } }
          checkSuites(first: 20, filterBy: {appId: $app, checkName: $gate}) {
            nodes {
              app { databaseId }
              checkRuns(first: 10, filterBy: {appId: $app, checkName: $gate, checkType: ALL}) {
                nodes {
                  databaseId name externalId status conclusion completedAt summary
                  repository { nameWithOwner }
                }
                pageInfo { hasNextPage }
              }
            }
            pageInfo { hasNextPage }
          }
        } }
      }
    }
  }
}"""


def _time(value):
    if not isinstance(value, str):
        raise ValueError("Missing audit timestamp")
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if result.tzinfo is None:
        raise ValueError("Audit timestamp must include a timezone")
    return result.astimezone(timezone.utc)


def audit_summary(summary, head, numbers, now, *, successful):
    """Only call after computing every open PR sharing this head.

    The caller publishes this with the final check write, after its status write.
    A normal pending gate is a successful audit; invalid metadata is not.
    """
    at = now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    record = {"head_sha": head, "pull_numbers": sorted(numbers),
              "attempted_at": at, "reconciled_at": at if successful else None}
    return summary + "\n\n" + MARKER + json.dumps(record, sort_keys=True) + " -->"


def _record(check, head, numbers):
    if check.get("status") != "completed":
        return {}
    lines = [line for line in ((check.get("output") or {}).get("summary") or "").splitlines()
             if line.startswith(MARKER) and line.endswith(" -->")]
    if len(lines) != 1:
        return {}
    try:
        record = json.loads(lines[0][len(MARKER):-4])
        if (record["head_sha"] != head or record["pull_numbers"] != sorted(numbers)
                or _time(record["attempted_at"]) != _time(check.get("completed_at"))):
            return {}
        if record["reconciled_at"] is not None and record["reconciled_at"] != record["attempted_at"]:
            return {}
        return record
    except (ValueError, TypeError, KeyError):
        return {}


def _snapshot(head, numbers, checks, rules, status=None):
    trusted = [c for c in checks if c.get("name") == rules["gate_name"]
               and c.get("head_sha") == head
               and c.get("external_id") == "pale-contribution-ready:" + head
               and (c.get("app") or {}).get("id") == rules["actions_app_id"]]
    check = max(trusted, key=lambda c: c["id"], default=None)
    record = _record(check, head, numbers) if check else {}
    return {"head_sha": head, "pull_numbers": sorted(numbers), "check": check, "status": status,
            "attempted_at": record.get("attempted_at"),
            "reconciled_at": record.get("reconciled_at")}


def _rest_checks(api, head, rules):
    checks = []
    for page in range(1, 101):
        params = urlencode({"check_name": rules["gate_name"], "filter": "all", "per_page": 100, "page": page})
        result = api.request(f"/repos/{api.repository}/commits/{head}/check-runs?{params}")
        batch = result.get("check_runs")
        if not isinstance(batch, list):
            raise ValueError("Incomplete GitHub gate snapshot")
        checks.extend(batch)
        if len(batch) < 100:
            return checks
    raise ValueError("Gate snapshot pagination exceeded limit")


def _latest_status(statuses, rules):
    matching = [s for s in statuses if s.get("context") == rules["gate_name"]]
    return max(matching, key=lambda s: s.get("created_at") or "", default=None)


def _rest_status(api, head, rules):
    statuses = []
    for page in range(1, 101):
        result = api.request(f"/repos/{api.repository}/commits/{head}/status?per_page=100&page={page}")
        batch = result.get("statuses")
        if not isinstance(batch, list):
            raise ValueError("Incomplete GitHub commit status snapshot")
        statuses.extend(batch)
        if len(batch) < 100:
            return _latest_status(statuses, rules)
    raise ValueError("Commit status snapshot pagination exceeded limit")


def _graphql_status(commit, rules):
    if "status" not in commit:
        raise ValueError("Missing GitHub commit status snapshot")
    status = commit["status"]
    if status is None:
        return None
    if not isinstance(status, dict) or not isinstance(status.get("contexts"), list):
        raise ValueError("Incomplete GitHub commit status contexts")
    contexts = []
    for context in status["contexts"]:
        if (not isinstance(context, dict) or not isinstance(context.get("context"), str)
                or not isinstance(context.get("state"), str)):
            raise ValueError("Incomplete GitHub commit status context")
        contexts.append({"context": context["context"], "state": context["state"].lower(),
                         "target_url": context.get("targetUrl"), "created_at": context.get("createdAt")})
    return _latest_status(contexts, rules)


def read_reconciliation_snapshots(api, pulls, rules):
    """Return {head_sha: {check, status, attempted_at, reconciled_at, pull_numbers}}.

    ``check`` is the latest trusted gate in REST shape, or None. Old gates without
    an audit marker still count as present, but do not claim successful coverage.
    ``status`` is the paired commit status in REST shape, or None, independently
    of whether a trusted check exists. Both are fetched in the same batch.
    GraphQL is read-only and batched; truncated connections use complete REST
    pagination. Changed heads or partial API responses abort instead of guessing.
    """
    groups = {}
    for pr in pulls:
        head = pr["head"]["sha"]
        if not SHA.fullmatch(head):
            raise ValueError("Invalid PR head SHA")
        groups.setdefault(head, []).append(pr)
    snapshots = {}
    selected = [group[0] for group in groups.values() if group[0].get("node_id")]
    for offset in range(0, len(selected), 50):
        batch = selected[offset:offset + 50]
        result = api.request("/graphql", "POST", {"query": GATE_QUERY, "variables": {
            "ids": [p["node_id"] for p in batch], "app": rules["actions_app_id"], "gate": rules["gate_name"]}})
        nodes = (result.get("data") or {}).get("nodes")
        if result.get("errors") or not isinstance(nodes, list) or len(nodes) != len(batch):
            raise ValueError("Incomplete GitHub gate snapshot")
        for pr, node in zip(batch, nodes):
            head = pr["head"]["sha"]
            if (not node or node.get("id") != pr["node_id"] or node.get("number") != pr["number"]
                    or node.get("headRefOid") != head
                    or (node.get("repository") or {}).get("nameWithOwner", "").casefold() != api.repository.casefold()):
                raise ValueError("GitHub gate snapshot changed or did not match the requested PR")
            commits = (node.get("commits") or {}).get("nodes")
            if not isinstance(commits, list) or len(commits) != 1 or commits[0].get("commit", {}).get("oid") != head:
                raise ValueError("GitHub gate snapshot did not match the current commit")
            commit = commits[0]["commit"]
            if (commit.get("repository") or {}).get("nameWithOwner", "").casefold() != api.repository.casefold():
                raise ValueError("GitHub commit snapshot did not match the base repository")
            status = _graphql_status(commit, rules)
            suites = commit.get("checkSuites")
            checks, truncated = [], False
            if not isinstance(suites, dict) or not isinstance(suites.get("nodes"), list) or "pageInfo" not in suites:
                raise ValueError("Incomplete GitHub gate suites")
            truncated = suites["pageInfo"]["hasNextPage"]
            for suite in suites["nodes"]:
                runs = suite.get("checkRuns") if suite else None
                if not isinstance(runs, dict) or not isinstance(runs.get("nodes"), list) or "pageInfo" not in runs:
                    raise ValueError("Incomplete GitHub gate checks")
                truncated |= runs["pageInfo"]["hasNextPage"]
                for run in runs["nodes"]:
                    if not run or (run.get("repository") or {}).get("nameWithOwner", "").casefold() != api.repository.casefold():
                        continue  # A fork's check is never a base-repository audit.
                    checks.append({"id": run["databaseId"], "name": run["name"], "head_sha": head,
                        "external_id": run.get("externalId"), "app": {"id": (suite.get("app") or {}).get("databaseId")},
                        "status": run["status"].lower(), "conclusion": (run.get("conclusion") or "").lower(),
                        "completed_at": run.get("completedAt"), "output": {"summary": run.get("summary")}})
            if truncated:
                checks = _rest_checks(api, head, rules)
            snapshots[head] = _snapshot(head, [p["number"] for p in groups[head]], checks, rules, status)
    for head, group in groups.items():
        if head not in snapshots:
            snapshots[head] = _snapshot(head, [p["number"] for p in group], _rest_checks(api, head, rules), rules,
                                        _rest_status(api, head, rules))
    return snapshots


def select_scheduled_prs(pulls, snapshots, now, limit=DEFAULT_HEAD_LIMIT):
    """Reserve half the bounded batch for oldest attempts, independent of time slots.

    The other half prioritizes unaudited or changed heads. Repeated metadata
    errors move only the attempt order, never the successful audit timestamp.
    """
    if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1:
        raise ValueError("Scheduled head limit must be a positive integer")
    groups = {}
    for pr in pulls:
        groups.setdefault(pr["head"]["sha"], []).append(pr)

    def oldest(head):
        at = snapshots[head]["attempted_at"]
        # A newly pushed head joins the queue at its update time. Treating every
        # missing marker as epoch would let a stream of new heads starve audits.
        waiting_since = _time(at) if at else max(
            (_time(p["updated_at"]) for p in groups[head] if p.get("updated_at")), default=now)
        return (waiting_since, min(p["number"] for p in groups[head]))

    def dirty(head):
        at = snapshots[head]["reconciled_at"]
        return (at is None or any(_time(p["updated_at"]) > _time(at)
                                 for p in groups[head] if p.get("updated_at")))

    ordered = sorted(groups, key=oldest)
    selected = set(ordered[:max(1, limit // 2)])
    for head in [h for h in ordered if dirty(h)] + ordered:
        if len(selected) >= limit:
            break
        selected.add(head)
    return {p["number"] for head in selected for p in groups[head]}
