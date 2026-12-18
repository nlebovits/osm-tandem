"""Select disputed joins from satellite passes before consulting the drone traces."""

import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from disagreement import from_geojson
from shapely.geometry import Polygon
from walls import review_walls


class PergaminoTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Install Node.js to test case review")
    def test_browser_difference_decisions(self):
        subprocess.run(  # noqa: S603 - repo test with no external arguments
            [shutil.which("node"), str(ROOT / "tests/differences.mjs")],
            check=True,
            timeout=20,
        )

    def test_subdivision_review_against_drone_traces(self):
        folder = ROOT / "examples/pergamino"
        cache = json.loads((folder.parent / "pergamino-differences.json").read_text())
        queue = []
        counts = {"a": 0, "b": 0}
        for path in sorted(folder.glob("*.json")):
            session = json.loads(path.read_text(encoding="utf-8"))
            draft = session["draft"]
            second = next(
                r for r in session["references"] if r["name"] == "Satellite run 2"
            )
            result, _ = from_geojson([draft, second], 5)
            flagged = [row for row in result["groups"] if row["priority"] < 3]
            self.assertEqual(len(cache[path.stem]), len(flagged))
            for saved, live in zip(cache[path.stem], flagged, strict=True):
                self.assertAlmostEqual(saved.pop("iou"), live["iou"], places=6)
                self.assertEqual(saved, {k: v for k, v in live.items() if k != "iou"})
            for side in counts:
                counts[side] += len(result[side])
                _, changes = review_walls([Polygon(f["xy"]) for f in result[side]])
                self.assertFalse(changes)
            for group in result["groups"]:
                if group["priority"] == 0:
                    queue.append((path, group["a"], group["kind"]))
        self.assertEqual(counts, {"a": 100, "b": 100})
        self.assertEqual(
            [(p.stem, ids, k) for p, ids, k in queue],
            [("P", ["6", "8"], "N:1"), ("W", ["11", "12"], "N:1")],
        )

        # Both aerial readings favor one roof in P and two in W. This
        # tests the review signal, not the true number of buildings.
        for path, ids, _ in queue:
            session = json.loads(path.read_text(encoding="utf-8"))
            refs = {r["name"]: r for r in session["references"]}
            for name in ("Aerial read 1", "Aerial read 2"):
                data, _ = from_geojson([session["draft"], refs[name]], 5)
                linked = [
                    g["kind"] for g in data["groups"] if set(ids).intersection(g["a"])
                ]
                self.assertEqual(
                    linked, ["N:1"] if path.stem == "P" else ["1:1", "1:1"]
                )
