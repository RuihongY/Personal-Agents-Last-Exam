"""Keep privileged metadata workflows and their platform event policies aligned."""
import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]


class ActionsPolicyTests(unittest.TestCase):
    def test_every_target_workflow_has_an_exact_scoped_event_policy(self):
        expected = {}
        for path in (ROOT / ".github/workflows").glob("*.yml"):
            text = path.read_text()
            # Our workflow event maps use two-space top-level event keys.
            event_map = text.split("\non:\n", 1)[1].split("\npermissions:", 1)[0]
            events = set(re.findall(r"^  ([a-z_]+):(?:\s*|\s*\[.*\])$", event_map, re.MULTILINE))
            if "pull_request_target" in events:
                expected[path.relative_to(ROOT).as_posix()] = events
        actual = {}
        for path in (ROOT / ".github/actions-policies").glob("*.json"):
            policy = json.loads(path.read_text())
            self.assertEqual(policy["enforcement"], "active")
            scope = policy["conditions"]["workflow_path"]
            self.assertEqual(set(policy["conditions"]), {"workflow_path"})
            self.assertEqual(scope["exclude"], [])
            self.assertEqual(len(scope["include"]), 1)
            workflow = scope["include"][0]
            self.assertNotIn(workflow, actual)
            self.assertEqual(len(policy["rules"]), 1)
            rule = policy["rules"][0]
            self.assertEqual(rule["type"], "restrict_action_events")
            events = rule["parameters"]["allowed_events"]
            self.assertEqual(len(events), len(set(events)))
            actual[workflow] = set(events)
        self.assertTrue(expected)
        self.assertEqual(actual, expected,
                         "A new trigger must not be blocked, and a new privileged workflow needs explicit policy review")

    def test_metadata_workflows_only_check_out_trusted_code(self):
        for name in ("proposal-lifecycle", "assign-proposal-reviewers", "sync-proposals",
                     "proposal-automation-health"):
            with self.subTest(workflow=name):
                text = (ROOT / f".github/workflows/{name}.yml").read_text()
                checkouts = re.findall(r"uses: actions/checkout@([^\s]+)", text)
                self.assertEqual(len(checkouts), 1)
                self.assertRegex(checkouts[0], r"^[a-f0-9]{40}$")
                self.assertIn("ref: ${{ github.event.repository.default_branch }}", text)
                self.assertIn("persist-credentials: false", text)
                self.assertNotRegex(text, r"ref:.*(?:head|merge|inputs\.)")
                self.assertNotRegex(text, r"repository:.*github\.event\.pull_request")
                self.assertNotRegex(text, r"\$\{\{[^\n]*(?:comment\.body|pull_request\.(?:body|title))")


if __name__ == "__main__":
    unittest.main()
