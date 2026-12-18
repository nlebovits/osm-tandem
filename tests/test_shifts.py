"""Synthetic registration reports for adjoining tiles of a single job."""

import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from shifts import check_shifts

DAY = "2022-07-01"


def measured(east, north=0, **extra):
    return {
        "status": "aligned",
        "method": "sift",
        "east_m": east,
        "north_m": north,
        "fit": 7,
        "checks": 3,
        "after_m": 0.2,
    } | extra


class ShiftChecks(unittest.TestCase):
    def setUp(self):
        self.tiles = [{"id": str(i), "row": i // 3, "col": i % 3} for i in range(9)]
        self.reports = {
            t["id"]: {"captures": {DAY: measured(0), "2021-01-01": measured(4)}}
            for t in self.tiles
        }

    def test_local_consensus_with_no_changes(self):
        self.reports["4"]["captures"][DAY] = measured(1.2, -1.6)
        self.reports["0"]["captures"][DAY] = {"status": "duplicate"}
        before = json.dumps(self.reports)
        with patch.dict("os.environ", TANDEM_LANGUAGE="es"):
            [warning] = check_shifts(self.tiles, self.reports)
        self.assertEqual(json.dumps(self.reports), before)
        self.assertEqual(warning["tile"], "4")
        self.assertEqual(warning["date"], DAY)
        self.assertEqual(warning["deviation_m"], 2)
        self.assertEqual(len(warning["support"]), 7)
        self.assertIn("teselas", warning["reason"])
        json.dumps(warning, allow_nan=False)

    def test_keep_local_patch_and_ambiguous_seam(self):
        for key in ("4", "5"):
            self.reports[key]["captures"][DAY] = measured(2.1)
        self.assertEqual(check_shifts(self.tiles, self.reports), [])
        for key in ("0", "1", "2", "5"):
            self.reports[key]["captures"][DAY] = measured(-2.1)
        self.assertEqual(check_shifts(self.tiles, self.reports), [])

    def test_only_reliable_adjacent_tiles_for_same_date(self):
        self.reports["0"]["captures"][DAY] = measured(1.5)
        self.assertEqual(check_shifts(self.tiles, self.reports), [])
        self.reports["0"]["captures"][DAY] = measured(2)
        self.assertEqual(len(check_shifts(self.tiles, self.reports)), 1)
        for sample in (
            {"status": "context"},
            measured(0, method="manual"),
            measured(0, checks=1),
            measured(0, local=True, translation_m=1),
            measured(float("nan")),
            measured(0, after_m=0.8),
            measured(0, after_m=None),
        ):
            self.reports["1"]["captures"][DAY] = sample
            self.assertEqual(check_shifts(self.tiles, self.reports), [])
        del self.reports["1"]["captures"][DAY]
        self.assertEqual(check_shifts(self.tiles, self.reports), [])
