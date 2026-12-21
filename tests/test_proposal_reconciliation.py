"""Durable gate coverage, bounded API reads and fair recovery after missed runs."""
from datetime import datetime, timedelta, timezone
import unittest
from unittest.mock import Mock

from scripts import proposal_reconciliation as audit

NOW = datetime(2026, 12, 6, 8, tzinfo=timezone.utc)
RULES = {"actions_app_id": 15368, "gate_name": "contribution-ready"}
REPO = "example/benchmark"


def iso(at):
    return at.strftime("%Y-%m-%dT%H:%M:%SZ")


def pr(number, **changes):
    result = {"number": number, "node_id": f"PR_{number}", "head": {"sha": f"{number:040x}"},
              "updated_at": iso(NOW - timedelta(days=4))}
    result.update(changes)
    return result


def check(pull, at=NOW, *, numbers=None, successful=True, **changes):
    head = pull["head"]["sha"]
    result = {"id": 10, "name": RULES["gate_name"], "head_sha": head,
              "external_id": "pale-contribution-ready:" + head, "app": {"id": 15368},
              "status": "completed", "conclusion": "action_required", "completed_at": iso(at),
              "output": {"summary": audit.audit_summary("Waiting for design approval", head,
                         numbers or [pull["number"]], at, successful=successful)}}
    result.update(changes)
    return result


def node(pull, checks=(), *, truncated=False):
    runs = [{"databaseId": c["id"], "name": c["name"], "externalId": c["external_id"],
             "status": c["status"].upper(), "conclusion": c["conclusion"].upper(),
             "completedAt": c["completed_at"], "summary": c["output"]["summary"],
             "repository": {"nameWithOwner": REPO}} for c in checks]
    return {"id": pull["node_id"], "number": pull["number"], "headRefOid": pull["head"]["sha"],
            "repository": {"nameWithOwner": REPO}, "commits": {"nodes": [{"commit": {
                "oid": pull["head"]["sha"], "repository": {"nameWithOwner": REPO}, "status": None, "checkSuites": {
                    "nodes": [{"app": {"databaseId": 15368}, "checkRuns": {
                        "nodes": runs, "pageInfo": {"hasNextPage": False}}}],
                    "pageInfo": {"hasNextPage": truncated}}}}]}}


def api_with(*nodes):
    api = Mock(repository=REPO)
    api.request.return_value = {"data": {"nodes": list(nodes)}}
    return api


def empty_snapshots(pulls):
    return {p["head"]["sha"]: audit._snapshot(p["head"]["sha"], [p["number"]], [], RULES) for p in pulls}


def mark(snapshots, pull, at, successful=True):
    head = pull["head"]["sha"]
    snapshots[head] = audit._snapshot(head, [pull["number"]], [check(pull, at, successful=successful)], RULES)


class GateSnapshotTests(unittest.TestCase):
    def test_paired_status_is_exact_context_and_independent_of_check_presence(self):
        pull = pr(399)
        for checks in ([], [check(pull)]):
            value = node(pull, checks)
            value["commits"]["nodes"][0]["commit"]["status"] = {"contexts": [
                {"context": "unrelated", "state": "SUCCESS", "targetUrl": None},
                {"context": "contribution-ready", "state": "PENDING", "targetUrl": "https://example.org/pr/399"}]}
            api = api_with(value)
            result = audit.read_reconciliation_snapshots(api, [pull], RULES)[pull["head"]["sha"]]
            self.assertEqual(result["status"]["state"], "pending")
            self.assertEqual(result["status"]["target_url"], "https://example.org/pr/399")
            self.assertEqual(result["check"] is not None, bool(checks))
            self.assertEqual(api.request.call_count, 1)

    def test_null_status_is_missing_but_incomplete_status_response_is_an_error(self):
        pull = pr(399)
        result = audit.read_reconciliation_snapshots(api_with(node(pull, [check(pull)])), [pull], RULES)
        self.assertIsNone(result[pull["head"]["sha"]]["status"])
        for partial in ({}, {"contexts": None}, {"contexts": [None]}, {"contexts": [{"context": "contribution-ready"}]}):
            value = node(pull)
            value["commits"]["nodes"][0]["commit"]["status"] = partial
            with self.subTest(partial=partial), self.assertRaises(ValueError):
                audit.read_reconciliation_snapshots(api_with(value), [pull], RULES)
        value = node(pull)
        del value["commits"]["nodes"][0]["commit"]["status"]
        with self.assertRaises(ValueError):
            audit.read_reconciliation_snapshots(api_with(value), [pull], RULES)

    def test_rest_status_fallback_paginates_and_uses_base_repository(self):
        pull = pr(399)
        del pull["node_id"]
        api = api_with()
        api.request.side_effect = [{"check_runs": [check(pull)]},
            {"statuses": [{"context": "other", "state": "success"}] * 100},
            {"statuses": [{"context": "contribution-ready", "state": "pending"}]}]
        result = audit.read_reconciliation_snapshots(api, [pull], RULES)[pull["head"]["sha"]]
        self.assertEqual(result["status"]["state"], "pending")
        self.assertEqual(api.request.call_args.args[0],
                         f"/repos/{REPO}/commits/{pull['head']['sha']}/status?per_page=100&page=2")

    def test_existing_pending_gate_is_present_and_successfully_audited(self):
        pull = pr(399)
        api = api_with(node(pull, [check(pull)]))
        result = audit.read_reconciliation_snapshots(api, [pull], RULES)[pull["head"]["sha"]]
        self.assertEqual(result["reconciled_at"], iso(NOW))
        self.assertEqual(result["check"]["conclusion"], "action_required")
        self.assertEqual(api.request.call_count, 1)
        self.assertEqual(api.request.call_args.args[:2], ("/graphql", "POST"))
        self.assertTrue(api.request.call_args.args[2]["query"].startswith("query "))

    def test_old_gate_without_marker_is_present_but_not_coverage(self):
        pull = pr(399)
        old = check(pull, output={"summary": "Old contribution gate"})
        result = audit.read_reconciliation_snapshots(api_with(node(pull, [old])), [pull], RULES)
        self.assertIsNotNone(result[pull["head"]["sha"]]["check"])
        self.assertIsNone(result[pull["head"]["sha"]]["reconciled_at"])

    def test_other_repo_app_name_and_external_id_do_not_claim_coverage(self):
        pull = pr(399)
        for field in ("repo", "app", "name", "external_id"):
            value = node(pull, [check(pull)])
            suite = value["commits"]["nodes"][0]["commit"]["checkSuites"]["nodes"][0]
            run = suite["checkRuns"]["nodes"][0]
            if field == "repo": run["repository"]["nameWithOwner"] = "contributor/fork"
            if field == "app": suite["app"]["databaseId"] = 99
            if field == "name": run["name"] = "other"
            if field == "external_id": run["externalId"] = "not-the-trusted-gate"
            with self.subTest(field=field):
                result = audit.read_reconciliation_snapshots(api_with(value), [pull], RULES)
                self.assertIsNone(result[pull["head"]["sha"]]["check"])

    def test_changed_head_or_partial_graphql_response_fails_closed(self):
        pull = pr(399)
        changed = node(pull)
        changed["headRefOid"] = "f" * 40
        for response in ({"data": {"nodes": [changed]}}, {"data": {"nodes": []}},
                         {"errors": [{"message": "temporarily unavailable"}], "data": {"nodes": [node(pull)]}}):
            api = api_with()
            api.request.return_value = response
            with self.subTest(response=response), self.assertRaises(ValueError):
                audit.read_reconciliation_snapshots(api, [pull], RULES)

    def test_commit_status_cannot_come_from_a_fork_repository(self):
        pull = pr(399)
        value = node(pull, [check(pull)])
        value["commits"]["nodes"][0]["commit"]["repository"]["nameWithOwner"] = "contributor/fork"
        with self.assertRaises(ValueError):
            audit.read_reconciliation_snapshots(api_with(value), [pull], RULES)

    def test_truncation_fetches_all_rest_pages_instead_of_ignoring_newest_gate(self):
        pull = pr(399)
        trusted = check(pull, id=1000)
        unrelated = check(pull, external_id="different")
        api = api_with()
        api.request.side_effect = [
            {"data": {"nodes": [node(pull, truncated=True)]}},
            {"check_runs": [unrelated] * 100}, {"check_runs": [trusted]}]
        result = audit.read_reconciliation_snapshots(api, [pull], RULES)
        self.assertEqual(result[pull["head"]["sha"]]["check"]["id"], 1000)
        self.assertIn("page=2", api.request.call_args.args[0])

    def test_reads_are_batched_and_shared_head_deduplicated(self):
        pulls = [pr(i) for i in range(1, 52)]
        pulls.append(pr(90, head=pulls[0]["head"]))
        api = api_with()
        by_id = {p["node_id"]: p for p in pulls}
        def request(path, method, payload):
            return {"data": {"nodes": [node(by_id[n]) for n in payload["variables"]["ids"]]}}
        api.request.side_effect = request
        result = audit.read_reconciliation_snapshots(api, pulls, RULES)
        self.assertEqual(api.request.call_count, 2)
        self.assertEqual(len(result), 51)
        self.assertEqual(result[pulls[0]["head"]["sha"]]["pull_numbers"], [1, 90])

    def test_shared_head_membership_and_completion_timestamp_bind_record(self):
        pull = pr(399)
        for changed in (check(pull, completed_at=iso(NOW + timedelta(seconds=1))),
                        check(pull, numbers=[399, 400]),
                        check(pull, status="in_progress")):
            result = audit._snapshot(pull["head"]["sha"], [399], [changed], RULES)
            self.assertIsNone(result["reconciled_at"])
            self.assertIsNone(result["attempted_at"])

    def test_failed_attempt_cannot_borrow_earlier_success(self):
        pull = pr(399)
        result = audit._snapshot(pull["head"]["sha"], [399], [check(pull, id=10),
            check(pull, NOW + timedelta(hours=1), id=11, successful=False)], RULES)
        self.assertEqual(result["attempted_at"], iso(NOW + timedelta(hours=1)))
        self.assertIsNone(result["reconciled_at"])


class FairRecoveryTests(unittest.TestCase):
    def test_old_missing_heads_are_recovered_across_irregular_and_repeated_hours(self):
        pulls = [pr(i) for i in range(399, 403)]
        snapshots = empty_snapshots(pulls)
        covered = set()
        for hour, minute in ((1, 0), (1, 35), (8, 0), (19, 0)):
            now = NOW.replace(hour=hour, minute=minute)
            selected = audit.select_scheduled_prs(pulls, snapshots, now, limit=2)
            covered |= selected
            for pull in pulls:
                if pull["number"] in selected:
                    mark(snapshots, pull, now)
        self.assertEqual(covered, {399, 400, 401, 402})

    def test_missing_current_head_and_new_activity_get_priority_budget(self):
        pulls = [pr(i) for i in range(1, 8)]
        snapshots = empty_snapshots(pulls)
        for pull in pulls[:6]: mark(snapshots, pull, NOW - timedelta(days=2))
        # 6 changed after its last audit; 7 has no current-head gate even though
        # its PR update is much older than 2h. Both share the batch with old work.
        pulls[5]["updated_at"] = iso(NOW - timedelta(hours=4))
        selected = audit.select_scheduled_prs(pulls, snapshots, NOW, limit=4)
        self.assertEqual(selected, {1, 2, 6, 7})

    def test_continuous_new_heads_do_not_starve_previously_audited_prs(self):
        cold = [pr(i) for i in range(1, 9)]
        snapshots = empty_snapshots(cold)
        for pull in cold: mark(snapshots, pull, NOW - timedelta(days=2))
        covered = set()
        for step in range(4):
            at = NOW + timedelta(minutes=step)
            hot = [pr(i, updated_at=iso(at)) for i in range(100 + step * 20, 120 + step * 20)]
            snapshots.update(empty_snapshots(hot))
            selected = audit.select_scheduled_prs(cold + hot, snapshots, at, limit=4)
            covered |= selected & set(range(1, 9))
            for pull in cold + hot:
                if pull["number"] in selected: mark(snapshots, pull, at)
        self.assertEqual(covered, set(range(1, 9)))

    def test_persistent_metadata_errors_rotate_without_claiming_success(self):
        pulls = [pr(i) for i in range(1, 9)]
        snapshots = empty_snapshots(pulls)
        covered = set()
        for step in range(4):
            at = NOW + timedelta(minutes=step)
            selected = audit.select_scheduled_prs(pulls, snapshots, at, limit=2)
            covered |= selected
            for pull in pulls:
                if pull["number"] in selected: mark(snapshots, pull, at, successful=pull["number"] > 4)
        self.assertEqual(covered, set(range(1, 9)))
        self.assertTrue(all(snapshots[p["head"]["sha"]]["reconciled_at"] is None for p in pulls[:4]))

    def test_selects_complete_shared_head_group_with_one_head_budget(self):
        pulls = [pr(399), pr(400, head=pr(399)["head"])]
        snapshots = empty_snapshots(pulls)
        self.assertEqual(audit.select_scheduled_prs(pulls, snapshots, NOW, limit=1), {399, 400})


if __name__ == "__main__":
    unittest.main()
