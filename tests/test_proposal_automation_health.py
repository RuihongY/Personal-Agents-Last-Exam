"""Health outcomes for real incident shapes; no credentials or network access."""
import copy
from datetime import timedelta
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import check_proposal_automation as health
from scripts.sync_proposals import APIError
from test_reviewer_routing import FakeAPI, RULES, event, pr

NOW = health.instant("2026-12-06T20:00:00Z")


def run(number, hours=1, conclusion="success", event_name="pull_request_target", head=None, attempt=1):
    at = health.iso(NOW - timedelta(hours=hours))
    return {"id": number, "run_attempt": attempt, "event": event_name,
            "head_sha": head or f"head-{number}", "head_branch": "main",
            "created_at": at, "run_started_at": at, "updated_at": at,
            "conclusion": conclusion, "html_url": f"https://github.com/example/repo/actions/runs/{number}"}


def proposal(number, **kwargs):
    return pr(number, **{"created_at": "2026-12-01T00:00:00Z",
                         "updated_at": "2026-12-05T00:00:00Z", **kwargs})


class StartupHealthTests(unittest.TestCase):
    def incidents(self, rows, options=None):
        return health.startup_incidents(rows, "proposal-lifecycle.yml", NOW, options or health.Options())

    def test_later_success_of_same_event_resolves_but_retains_incident(self):
        rows = [run(2, 1), run(1, 3, "startup_failure")]
        incidents = self.incidents(rows)
        self.assertEqual(len(incidents), 1)
        self.assertTrue(incidents[0]["resolved"])
        self.assertEqual(incidents[0]["run_id"], 1)

    def test_dispatch_recovery_does_not_mask_target_policy_failure(self):
        rows = [run(1, 3, "startup_failure"), run(2, 1, event_name="workflow_dispatch")]
        self.assertFalse(self.incidents(rows)[0]["resolved"])

    def test_same_head_deliveries_are_deduplicated_and_rerun_can_recover(self):
        failures = [run(1, 4, "startup_failure", head="same"), run(2, 3, "startup_failure", head="same")]
        self.assertEqual([x["run_id"] for x in self.incidents(failures)], [2])
        recovered = self.incidents(failures + [run(2, 1, head="same", attempt=2)])
        self.assertEqual(len(recovered), 1)
        self.assertTrue(recovered[0]["resolved"])

    def test_success_before_new_failure_does_not_hide_regression(self):
        self.assertFalse(self.incidents([run(1, 4), run(2, 1, "startup_failure")])[0]["resolved"])

    def test_rolling_window_and_explicit_cutoff_do_not_alarm_forever(self):
        self.assertEqual(self.incidents([run(1, 25, "startup_failure")]), [])
        opts = health.Options(since=NOW - timedelta(hours=2))
        self.assertEqual(self.incidents([run(1, 3, "startup_failure")], opts), [])
        self.assertEqual(len(self.incidents([run(2, 1, "startup_failure")], opts)), 1)


class ProposalHealthTests(unittest.TestCase):
    def check(self, pulls, configure=None, missing=(), missing_status=(), statuses=None, successes=()):
        api = FakeAPI(pulls)
        if configure:
            configure(api)
        gates = {p["head"]["sha"]: {"check": None if p["number"] in missing else {
            "name": "contribution-ready", "conclusion": "success" if p["number"] in successes else "action_required", "status": "completed"},
            "status": None if p["number"] in missing_status else {
                "context": "contribution-ready", "state": (statuses or {}).get(p["number"], "pending")}}
            for p in pulls}
        report = health.new_report(api.repository, NOW)
        with patch.object(health, "read_reconciliation_snapshots", return_value=gates) as bulk, \
                patch.object(health, "open_review_snapshots", side_effect=lambda api, candidates: {
                    p["number"]: copy.deepcopy(api.reviews[p["number"]]) for p in candidates}):
            health.check_proposals(api, RULES, report, NOW, health.Options())
        self.assertEqual(len(bulk.call_args.args[1]), len(pulls))
        self.assertEqual(api.posts, [])
        return report, api

    def test_assigned_pr_missing_gate_is_reported_without_calling_it_unreviewed(self):
        report, api = self.check([proposal(399, requested_reviewers=[{"login": "haolun-wu"}])], missing={399})
        self.assertEqual([(f["code"], f["pr"]) for f in report["findings"]], [("gate_missing", 399)])
        self.assertFalse(any("timeline" in str(call) or "reviews" in str(call) for call in api.calls))

    def test_pending_gate_and_no_approval_label_are_not_automation_failures(self):
        report, _ = self.check([proposal(423, requested_reviewers=[{"login": "haolun-wu"}])])
        self.assertEqual(report["findings"], [])

    def test_partial_status_write_and_contradictory_gate_pair_are_detected(self):
        pulls = [proposal(n, requested_reviewers=[{"login": "haolun-wu"}]) for n in range(1, 6)]
        report, _ = self.check(pulls, successes={1, 3}, statuses={1: "success", 4: "success"}, missing_status={5})
        self.assertEqual([(f["pr"], f["code"]) for f in report["findings"]],
                         [(3, "gate_inconsistent"), (4, "gate_inconsistent"), (5, "gate_missing")])
        self.assertEqual(report["findings"][-1]["missing_components"], ["StatusContext"])

    def test_both_missing_gate_parts_produce_one_actionable_finding(self):
        report, _ = self.check([proposal(1, requested_reviewers=[{"login": "haolun-wu"}])], missing={1}, missing_status={1})
        self.assertEqual(len(report["findings"]), 1)
        self.assertEqual(report["findings"][0]["missing_components"], ["trusted CheckRun", "StatusContext"])

    def test_maintenance_pr_requires_gate_but_not_proposal_routing(self):
        report, api = self.check([proposal(323, title="Fix Core asset handling")], missing={323})
        self.assertEqual(report["open_pr_count"], 1)
        self.assertEqual(report["proposal_count"], 0)
        self.assertEqual([f["code"] for f in report["findings"]], ["gate_missing"])
        self.assertFalse(any("timeline" in str(call) or "files" in str(call) for call in api.calls))

    def test_bulk_reader_receives_full_same_head_group_including_maintenance(self):
        pulls = [proposal(1, requested_reviewers=[{"login": "haolun-wu"}]),
                 proposal(2, title="Maintenance", head={"sha": f"{1:040x}"})]
        report, _ = self.check(pulls)
        self.assertEqual(report["open_pr_count"], 2)
        self.assertEqual(report["proposal_count"], 1)
        self.assertEqual(report["findings"], [])

    def test_submitted_review_consumes_request_without_losing_ownership(self):
        def configure(api):
            api.reviews[409] = [{"state": "CHANGES_REQUESTED", "user": {"login": "haolun-wu"}}]
        report, api = self.check([proposal(409)], configure)
        self.assertEqual(report["findings"], [])
        self.assertFalse(any("timeline" in str(call) or "files" in str(call) for call in api.calls))

    def test_manual_human_review_outside_routing_pool_is_not_a_missing_review(self):
        def configure(api):
            api.reviews[1] = [{"state": "COMMENTED", "user": {"login": "another-maintainer", "type": "User"}}]
        report, _ = self.check([proposal(1)], configure)
        self.assertEqual(report["findings"], [])

    def test_explicit_human_removal_is_preserved_but_bot_only_history_is_not(self):
        def configure(api):
            api.events[1] = [event("manual-reviewer"), event("manual-reviewer", "review_request_removed", 2)]
            api.events[2] = [event("chatgpt-codex-connector[bot]")]
            api.reviews[2] = [{"state": "COMMENTED", "user": {"login": "chatgpt-codex-connector[bot]", "type": "Bot"}}]
        report, _ = self.check([proposal(1), proposal(2)], configure)
        self.assertEqual([(f["code"], f["pr"]) for f in report["findings"]], [("reviewer_missing", 2)])

    def test_draft_recent_activity_manual_team_and_verified_owner_exceptions(self):
        pulls = [proposal(1, draft=True),
                 proposal(2, updated_at=health.iso(NOW - timedelta(minutes=10))),
                 proposal(3, labels=[{"name": "review-routing:manual"}]),
                 proposal(4, requested_teams=[{"slug": "reviewers"}]),
                 proposal(5, user={"login": "DavidZWZ", "id": 57624585})]
        report, _ = self.check(pulls, missing={1, 2})
        self.assertEqual(report["findings"], [])

    def test_owner_name_without_matching_identity_does_not_bypass_check(self):
        report, _ = self.check([proposal(1, user={"login": "DavidZWZ", "id": 17})])
        self.assertEqual(report["findings"][0]["code"], "reviewer_missing")

    def test_invalid_proposal_metadata_is_an_author_action_not_a_routing_bug(self):
        def configure(api):
            api.text[api.files[1][0]["filename"]] = "Not a completed proposal"
        report, _ = self.check([proposal(1)], configure)
        self.assertEqual(report["findings"], [])
        self.assertEqual(report["observations"][0]["reason"], "proposal_metadata")

    def test_incomplete_bulk_data_is_not_silently_treated_as_healthy(self):
        api = FakeAPI([proposal(1)])
        with patch.object(health, "read_reconciliation_snapshots", return_value={}):
            with self.assertRaisesRegex(ValueError, "Incomplete current-head"):
                health.check_proposals(api, RULES, health.new_report(api.repository, NOW), NOW, health.Options())


class RecoveryAndSafetyTests(unittest.TestCase):
    def test_recovery_age_is_tolerant_but_late_index_is_reported(self):
        report = health.new_report("example/repo", NOW)
        def runs(api, workflow, **params):
            if params.get("event") == "pull_request_target":
                return []
            if params.get("event") == "workflow_dispatch":
                return []
            hours = {"assign-proposal-reviewers.yml": 12, "proposal-lifecycle.yml": 7, "sync-proposals.yml": 5}[workflow]
            return [run(1, hours, event_name="schedule")]
        with patch.object(health, "workflow_runs", side_effect=runs):
            health.check_workflows(None, report, NOW, health.Options())
        self.assertEqual([(x["code"], x["workflow"]) for x in report["findings"]], [("recovery_stale", "sync-proposals.yml")])

    def test_recent_index_workflow_run_counts_even_if_schedule_is_delayed(self):
        report = health.new_report("example/repo", NOW)
        def runs(api, workflow, **params):
            if params.get("event") == "pull_request_target":
                return []
            event_name = "workflow_run" if workflow == "sync-proposals.yml" else params["event"]
            return [run(1, 1, event_name=event_name)]
        with patch.object(health, "workflow_runs", side_effect=runs):
            health.check_workflows(None, report, NOW, health.Options())
        self.assertEqual(report["findings"], [])

    def test_non_default_branch_or_target_success_does_not_count_as_recovery(self):
        report = health.new_report("example/repo", NOW)
        rows = [run(1, event_name="pull_request_target"), {**run(2, event_name="schedule"), "head_branch": "untrusted"}]
        with patch.object(health, "workflow_runs", return_value=rows):
            health.check_workflows(None, report, NOW, health.Options())
        self.assertEqual([f["code"] for f in report["findings"]], ["recovery_stale"] * 3)

    def test_network_failure_still_writes_failed_artifact(self):
        with tempfile.TemporaryDirectory() as tmp, \
                patch.object(health, "check_workflows", side_effect=APIError(403, "read denied")), \
                patch("builtins.print"), \
                patch.dict(health.os.environ, {"GITHUB_STEP_SUMMARY": str(Path(tmp) / "summary.md")}):
            output = Path(tmp) / "health.json"
            self.assertEqual(health.main(["--output", str(output)]), 1)
            report = json.loads(output.read_text())
            self.assertFalse(report["complete"])
            self.assertEqual(report["findings"][0]["code"], "inspection_incomplete")
            self.assertIn("read denied", (Path(tmp) / "summary.md").read_text())

    def test_read_only_client_blocks_remote_mutations(self):
        api = health.ReadOnlyGitHub("example/repo", "unused")
        with patch.object(health.GitHub, "request", return_value={}) as request:
            api.request("/repos/example/repo/pulls")
            api.request("/graphql", "POST", {"query": "query ProposalHealth { viewer { login } }"})
            for path, method, data in [
                ("/repos/example/repo/issues/1/comments", "POST", {"body": "/approve-plan sha"}),
                ("/repos/example/repo/pulls/1/merge", "PUT", {}),
                ("/graphql", "POST", {"query": "mutation { approve }"}),
                ("/graphql", "POST", {"query": "query Q { viewer { login } } mutation M { approve }"}),
            ]:
                with self.subTest(path=path, method=method):
                    with self.assertRaisesRegex(ValueError, "cannot write"):
                        api.request(path, method, data)
            self.assertEqual(request.call_count, 2)


if __name__ == "__main__":
    unittest.main()
