"""Tests for skills/env/skills/env-real-data: the check, the local statistics helper and the visual report."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKILL = os.path.join(ROOT, "skills", "env", "skills", "env-real-data")
CHECK = os.path.join(SKILL, "scripts", "check_real_data.py")
STATS = os.path.join(SKILL, "scripts", "collect_stats.py")
EXAMPLES = os.path.join(SKILL, "scripts", "examples")


def load(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def save(path, data):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh)


def read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def run(*args):
    return subprocess.run([sys.executable, *args], capture_output=True, text=True)


class EnvRealDataTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="env-real-data-")
        for name in ("passing-example", "passing-example-local", "failing-example"):
            shutil.copytree(os.path.join(EXAMPLES, name), os.path.join(self.tmp, name))
        self.example = self.app("passing-example")
        self.manifest = os.path.join(self.example, "evidence", "data", "real-data.json")
        self.seed = os.path.join(self.example, "fixtures", "evaluation.json")
        self.dataset = os.path.join(self.example, "contribution", "dataset.json")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def app(self, name):
        return os.path.join(self.tmp, name)

    def check(self, *args, expected=0):
        report = os.path.join(self.tmp, "result.json")
        html = os.path.join(self.tmp, "result.html")
        result = run(CHECK, "--app", self.example, "--json", report, "--html", html, *args)
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return load(report), read(html)

    def test_passing_example_passes_and_writes_the_report(self):
        html = os.path.join(self.tmp, "passing.html")
        r = run(CHECK, "--app", self.app("passing-example"), "--html", html)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("PASS", r.stdout)
        self.assertIn("Local collection against the seed", r.stdout)
        page = read(html)
        self.assertIn("✓ PASS", page)
        self.assertIn("Real share by record kind and month", page)

    def test_failing_example_names_each_problem(self):
        html = os.path.join(self.tmp, "failing.html")
        r = run(CHECK, "--app", self.app("failing-example"), "--html", html)
        self.assertEqual(r.returncode, 1)
        for expected in ("months below 80% real", "below 80% real across all its records",
                         "no local collection statistics", "fewer than 5 records", "phone numbers outside 555-01xx",
                         "email addresses outside example/test domains", "links outside example/test hosts",
                         "no collection date", "no selection rule"):
            self.assertIn(expected, r.stdout)
        self.assertIn("✕ FAIL", read(html))

    def test_relabelled_record_without_a_page_hash_fails(self):
        labels = os.path.join(self.app("passing-example"), "evidence", "data", "labels.json")
        data = load(labels)
        first = next(k for k, v in data.items() if v.get("label") == "real")
        data[first].pop("page_sha256")
        save(labels, data)
        r = run(CHECK, "--app", self.app("passing-example"))
        self.assertEqual(r.returncode, 1)
        self.assertIn("lack source_id or page_sha256", r.stdout)

    def test_time_sensitive_clock_is_advisory_and_uses_only_linked_sources(self):
        man = load(self.manifest)
        man["clocks"] = {f: "2027-06-01T09:00:00-07:00" for f in man["seed_files"]}
        man["collected"] = ["2027-06-01"]  # An unlinked date cannot make old inventory current.
        save(self.manifest, man)
        result, page = self.check()
        warnings = [n for n in result["notes"] if "advisory limit" in n]
        self.assertEqual(len(warnings), 1)
        self.assertIn("slots", warnings[0])
        self.assertIn("31 days", warnings[0])
        self.assertIn("✓ PASS", page)
        self.assertIn("31 days", page)
        relaxed, _ = self.check("--clock-days", "200")
        self.assertFalse(any("advisory limit" in n for n in relaxed["notes"]))

    def test_missing_or_mistyped_paths_cannot_pass_with_zero_samples(self):
        man = load(self.manifest)
        for k in man["kinds"]:
            if k["public"]:
                k["path"] = k["kind"]  # These arrays actually live under data.
        save(self.manifest, man)
        result, page = self.check(expected=1)
        self.assertIn("✕ FAIL", page)
        self.assertTrue(any("venues must be an array" in f for f in result["fails"]))
        self.assertTrue(any("slots must be an array" in f for f in result["fails"]))

    def test_empty_inputs_are_not_successful_evidence(self):
        man = load(self.manifest)
        for key in ("kinds", "seed_files"):
            with self.subTest(key=key):
                save(self.manifest, {**man, key: []})
                result, _ = self.check(expected=1)
                self.assertTrue(any(key in f for f in result["fails"]))
        save(self.manifest, man)
        seed = load(self.seed)
        seed["data"]["slots"] = []
        save(self.seed, seed)
        result, _ = self.check(expected=1)
        self.assertTrue(any("slots: no public records" in f for f in result["fails"]))

    def test_missing_seed_is_reported_as_an_evidence_error(self):
        os.unlink(self.seed)
        result, page = self.check(expected=1)
        self.assertTrue(any("cannot read seed" in f for f in result["fails"]))
        self.assertIn("✕ FAIL", page)

    def test_private_only_needs_no_public_collection_but_still_scans_seed(self):
        man = load(self.manifest)
        man["kinds"] = [k for k in man["kinds"] if not k["public"]]
        for key in ("local_collection", "local_distributions", "product_counts", "leak_scan"):
            man.pop(key)
        save(self.manifest, man)
        dataset = load(self.dataset)
        dataset["sources"] = [s for s in dataset["sources"] if s["kind"] == "synthetic"]
        save(self.dataset, dataset)
        seed = {"data": {"reservations": load(self.seed)["data"]["reservations"]}}
        save(self.seed, seed)
        report, page = self.check()
        self.assertFalse(report["fails"])
        self.assertIn("✓ PASS", page)
        seed["data"]["reservations"][0]["link"] = "https://outside.org/archive/site.example.com/menu"
        save(self.seed, seed)
        report, page = self.check(expected=1)
        self.assertTrue(any("links outside" in f for f in report["fails"]))
        self.assertNotIn("outside.org", page)

    def test_public_kinds_keep_published_values_and_private_kinds_are_scanned(self):
        seed = load(self.seed)
        seed["data"]["venues"][0]["phone"] = "(213) 482-1957"
        seed["data"]["venues"][0]["website"] = "https://www.bramble-table-la.com/"
        save(self.seed, seed)
        man = load(self.manifest)
        venues = next(k for k in man["kinds"] if k["kind"] == "venues")
        self.assertTrue({"name", "phone", "url", "website", "address"}.issubset(venues["public_fields"]))
        report, _ = self.check()
        self.assertFalse(report["fails"])
        venues["public_fields"].remove("phone")
        save(self.manifest, man)
        report, _ = self.check(expected=1)
        self.assertTrue(any("phone numbers outside 555-01xx" in f and "venues" in f for f in report["fails"]))
        venues["public_fields"].append("phone")
        save(self.manifest, man)
        seed["data"]["reservations"][0]["note"] = "Called back on (213) 482-1957"
        save(self.seed, seed)
        report, _ = self.check(expected=1)
        self.assertTrue(any("phone numbers outside 555-01xx" in f and "reservations" in f for f in report["fails"]))

    def test_public_record_does_not_exempt_nested_private_contact(self):
        seed = load(self.seed)
        seed["data"]["venues"][0]["my_booking"] = {"guest": {"contact_email": "guest@private-mail.org"}}
        save(self.seed, seed)
        man = load(self.manifest)
        venues = next(k for k in man["kinds"] if k["kind"] == "venues")
        # Even listing an object cannot exempt every leaf below it.
        for declare_parent in (False, True):
            with self.subTest(declare_parent=declare_parent):
                if declare_parent:
                    venues["public_fields"].append("my_booking")
                    save(self.manifest, man)
                report, _ = self.check(expected=1)
                self.assertTrue(any("email addresses outside example/test domains" in f
                                    and "my_booking.guest.contact_email" in f for f in report["fails"]))

    def test_literal_json_key_cannot_impersonate_a_public_field_path(self):
        seed = load(self.seed)
        seed["data"]["venues"][0]["phone"] = "202-200-0001"
        save(self.seed, seed)
        self.check()
        # This is a separate top-level key, not the public venues array.
        seed["data.venues[0]"] = {"phone": "202-200-0001"}
        save(self.seed, seed)
        report, _ = self.check(expected=1)
        self.assertTrue(any("phone numbers outside 555-01xx" in f for f in report["fails"]))

    def test_people_as_published_only_on_public_kinds(self):
        man = load(self.manifest)
        venues = next(k for k in man["kinds"] if k["kind"] == "venues")
        venues["people_fields"], venues["people"] = ["host"], "as published"
        save(self.manifest, man)
        report, _ = self.check()
        self.assertFalse(any("people fields" in f for f in report["fails"]))
        reservations = next(k for k in man["kinds"] if k["kind"] == "reservations")
        reservations["people"] = "as published"
        for declares_fields in (True, False):
            with self.subTest(declares_fields=declares_fields):
                if not declares_fields:
                    reservations.pop("people_fields")
                save(self.manifest, man)
                report, _ = self.check(expected=1)
                self.assertTrue(any(f.startswith("reservations: people fields") for f in report["fails"]))

    def test_private_records_must_have_synthetic_labels(self):
        path = os.path.join(self.example, "evidence", "data", "labels.json")
        labels = load(path)
        public_id = load(self.seed)["data"]["venues"][0]["id"]
        private_id = load(self.seed)["data"]["reservations"][0]["id"]
        for label in ("real", "mixed", "filled"):
            with self.subTest(label=label):
                labels[private_id] = {**labels[public_id], "label": label, "fields": ["starts_at"],
                                      "reason": "Synthetic regression fixture", "based_on": public_id}
                save(path, labels)
                report, _ = self.check("--examples", "0", expected=1)
                self.assertEqual(report["fails"], [
                    f"reservations: 1 private records must be synthetic (e.g. {private_id})"])

    def test_private_order_can_only_reference_an_exact_published_value_in_this_seed(self):
        man = load(self.manifest)
        reservations = next(k for k in man["kinds"] if k["kind"] == "reservations")
        reservations["public_references"] = {"venue_phone": "venues.phone"}
        save(self.manifest, man)
        seed = load(self.seed)
        row = seed["data"]["reservations"][0]
        row["venue_phone"] = seed["data"]["venues"][0]["phone"] = "(213) 600-0000"
        save(self.seed, seed)
        self.check()
        row["venue_phone"] = "(213) 600-0000 ext 2"
        row["guest_phone"] = "(213) 600-0000"
        save(self.seed, seed)
        report, _ = self.check(expected=1)
        self.assertTrue(any("venue_phone" in f and "guest_phone" in f for f in report["fails"]))

    def test_only_original_public_fields_of_mixed_rows_are_exempt(self):
        man = load(self.manifest)
        venues = next(k for k in man["kinds"] if k["kind"] == "venues")
        venues["public_fields"].append("contact.phone")
        save(self.manifest, man)
        seed = load(self.seed)
        row = seed["data"]["venues"][0]
        row["contact"] = {"phone": "(213) 600-0000"}
        save(self.seed, seed)
        path = os.path.join(self.example, man["labels"])
        labels = load(path)
        label = labels[row["id"]]
        label.update(label="mixed", fields=["description"], reason="Rewritten description")
        save(path, labels)
        self.check("--examples", "0")
        for category, fields in (("mixed", ["contact"]), ("mixed", ["contact.phone"]), ("synthetic", [])):
            with self.subTest(category=category, fields=fields):
                label.update(label=category, fields=fields)
                save(path, labels)
                report, _ = self.check("--examples", "0", expected=1)
                self.assertTrue(any("contact.phone" in f for f in report["fails"]))

    def test_ambiguous_field_declarations_fail(self):
        template = os.path.join(EXAMPLES, "passing-example", "evidence", "data", "real-data.json")
        for kind, change in (("venues", {"public_fields": "phone"}),
                             ("venues", {"identifying_fields": ["phone"]}),
                             ("reservations", {"public": "false"}),
                             ("reservations", {"public_fields": ["guest_phone"]}),
                             ("reservations", {"public_references": {"guest_phone": "venues.unlisted"}})):
            with self.subTest(change=change):
                man = load(template)
                next(k for k in man["kinds"] if k["kind"] == kind).update(change)
                save(self.manifest, man)
                report, _ = self.check(expected=1)
                self.assertTrue(any(f.startswith(kind + ":") for f in report["fails"]))

    def test_unrelated_old_source_does_not_reclassify_filled_months(self):
        before, _ = self.check()
        dataset = load(self.dataset)
        dataset["sources"].append({"source_id": "other", "kind": "collected",
                                   "collection": {"collected_at": "2025-01-01"}})
        save(self.dataset, dataset)
        after, _ = self.check()
        self.assertEqual(after["table"], before["table"])
        self.assertEqual(after["notes"], before["notes"])

    def test_low_share_and_rare_values_are_advisory_but_missing_filter_is_an_error(self):
        seed = load(self.seed)
        seed["data"]["venues"][0]["cuisine"] = "Rare cuisine"
        # Move 26 filled records into a month with 100 real records, giving 79%.
        for slot in seed["data"]["slots"][::5][:26]:
            slot["starts_at"] = "2026-12-11"
        save(self.seed, seed)
        result, page = self.check()
        self.assertTrue(any("below 80%" in n for n in result["notes"]))
        self.assertTrue(any("fewer than 5" in n for n in result["notes"]))
        self.assertIn("✓ PASS", page)
        adjusted, _ = self.check("--threshold", "0.75", "--min-per-filter", "1")
        self.assertFalse(any("below" in n or "fewer than" in n for n in adjusted["notes"]))
        del seed["data"]["venues"][0]["cuisine"]
        save(self.seed, seed)
        failed, _ = self.check(expected=1)
        self.assertTrue(any("missing declared filter field cuisine" in f for f in failed["fails"]))

    def test_month_uses_counting_zone_and_preserves_date_only_records(self):
        seed = load(self.seed)
        seed["data"]["slots"][0]["starts_at"] = "2026-11-01T00:30:00Z"
        seed["data"]["slots"][1]["starts_at"] = "2026-11-01"
        save(self.seed, seed)
        result, _ = self.check()
        slots = {r["month"]: r for r in result["table"] if r["kind"] == "slots"}
        self.assertEqual(slots["2026-10"]["filled"], 1)
        self.assertEqual(slots["2026-11"]["filled"], 1)

    def test_collect_stats_writes_the_local_collection_and_finds_a_private_leak(self):
        local = self.app("passing-example-local")
        parsed = os.path.join(local, "parsed.jsonl")
        rows = [json.loads(line) for line in read(parsed).splitlines() if line.strip()]
        public_row = next(row for row in rows if row["kind"] == "venues")
        seed = load(self.seed)
        # Preserve the published values from the local fixture through both commands.
        for field in ("name", "phone", "url"):
            seed["data"]["venues"][0][field] = public_row["fields"][field]
        save(self.seed, seed)
        args = ("--app", self.example, "--raw", local, "--parsed", parsed)
        r = run(STATS, *args, "--write")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        man = load(self.manifest)
        venues = next(x for x in man["local_collection"] if x["kind"] == "venues")
        self.assertEqual(venues["records"], 1240)
        self.assertEqual(sum(venues["by_source"].values()), venues["records"])
        self.assertIn("venues", man["local_distributions"])
        self.assertEqual(man["leak_scan"]["terms"], 0)
        self.assertEqual(man["leak_scan"]["hits"], 0)
        self.check()

        # A non-public account value is different from a published business name.
        private_value = "Synthetic private account note 8472"
        public_row["fields"]["private_account_note"] = private_value
        with open(parsed, "w", encoding="utf-8") as fh:
            for row in rows:
                fh.write(json.dumps(row) + "\n")
        next(k for k in man["kinds"] if k["kind"] == "venues")["identifying_fields"] = ["private_account_note"]
        save(self.manifest, man)
        r = run(STATS, *args, "--write")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(load(self.manifest)["leak_scan"]["terms"], 1)
        self.check()

        # The private value must still be caught if copied into a declared public field.
        seed["data"]["venues"][0]["name"] = private_value
        save(self.seed, seed)
        r = run(STATS, *args, "--write")
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn("1 found in the seed", r.stdout)
        self.assertEqual(load(self.manifest)["leak_scan"]["hits"], 1)
        report, _ = self.check(expected=1)
        self.assertTrue(any("scan for non-public identifiers is missing or not clean" in f for f in report["fails"]))


if __name__ == "__main__":
    unittest.main()
