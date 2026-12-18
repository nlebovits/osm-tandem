"""Synthetic, metre-scale tests of Tandem's group comparison."""

import json
import sys
import unittest
from pathlib import Path

from shapely import MultiPolygon, box

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from subdivisions import compare_groups


class SubdivisionTests(unittest.TestCase):
    def test_split_and_merge_survive_perfect_exterior_agreement(self):
        whole = [box(0, 0, 10, 10)]
        # Same area after union, even with a drafting overlap.
        parts = [box(0, 0, 6, 10), box(5, 0, 10, 10)]
        for a, b, kind in [(whole, parts, "1:N"), (parts, whole, "N:1")]:
            (group,) = compare_groups(a, b)
            self.assertEqual(group["kind"], kind)
            self.assertEqual(group["priority"], 0)
            self.assertEqual(group["iou"], 1)
            self.assertTrue(group["balanced"])
            self.assertEqual(json.loads(json.dumps(group)), group)

    def test_links_require_one_square_metre_and_strict_majority(self):
        p = box(0, 0, 2, 2)
        for q in [box(1, 0, 3, 2), box(0, 0, 0.9, 1), box(2, 0, 3, 2)]:
            groups = compare_groups([p], [q])
            self.assertEqual([g["kind"] for g in groups], ["1:0", "0:1"])
            self.assertTrue(all(g["priority"] == 2 for g in groups))
        (linked,) = compare_groups([p], [box(0, 0, 1, 1)])
        self.assertEqual(linked["kind"], "1:1")
        self.assertFalse(linked["balanced"])
        self.assertEqual(linked["priority"], 1)

    def test_connected_chain_and_review_order(self):
        a = [box(0, 0, 6, 2), box(6, 0, 8, 2)]
        b = [box(0, 0, 2, 2), box(2, 0, 8, 2)]
        a += [box(10, 0, 14, 2), box(20, 0, 25, 2)]
        b += [a[2], box(20, 0, 22, 2), box(22, 0, 24, 2)]
        split, chain, single = compare_groups(a, b)
        self.assertEqual((split["kind"], split["iou"]), ("1:N", 0.8))
        self.assertEqual(chain["kind"], "N:M")
        self.assertEqual(chain["a"], [0, 1])
        self.assertEqual(chain["b"], [0, 1])
        self.assertEqual(single["priority"], 3)

    def test_multipart_and_missing_pass(self):
        parts = [box(0, 0, 1, 1), box(5, 0, 6, 1)]
        group = compare_groups([MultiPolygon(parts)], [parts[0]])[0]
        self.assertFalse(group["balanced"])  # Exactly half the larger shape.
        self.assertEqual(group["iou"], 0.5)
        self.assertEqual(compare_groups([], []), [])
        self.assertEqual(len(compare_groups(parts, [])), 2)

    def test_balance_is_distinct_from_iou(self):
        # 60% of each side overlaps but only 3/7 of their combined extent.
        pieces = [box(2, 0, 7, 1), box(2, 1, 7, 2)]
        (group,) = compare_groups([box(0, 0, 5, 2)], pieces)
        self.assertTrue(group["balanced"])
        self.assertAlmostEqual(group["iou"], 3 / 7)
        self.assertEqual(group["priority"], 1)
