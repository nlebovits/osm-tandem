"""Joint wall review on synthetic neighbouring roofs, in metres."""

import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import shapely as sh
from shapely import box

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from walls import review_walls

can_clean = hasattr(sh, "coverage_clean") and sh.geos_version >= (3, 14)


class TestWalls(unittest.TestCase):
    @unittest.skipUnless(
        sh.geos_version >= (3, 12), "Coverage validation requires GEOS 3.12"
    )
    def test_already_aligned_corner_and_real_gap(self):
        self.assertEqual(review_walls([]), ({}, {}))
        p = box(0, 0, 5, 8)
        for q in (box(5, 0, 9, 8), box(5, 8, 9, 11), box(5.03, 0, 9, 8)):
            self.assertEqual(review_walls([p, q]), ({}, {}))

    @unittest.skipUnless(
        can_clean, "Coverage clean requires Shapely 2.2 with GEOS 3.14"
    )
    def test_chain_and_shared_nodes(self):
        # A small overlap at one end and a T junction at the other.
        roofs = [box(0, 0, 6, 8), box(5.98, 0, 10, 8), box(10, 1, 12, 7)]
        raw = [p.wkb for p in roofs]
        flags, proposals = review_walls(roofs)
        self.assertEqual(set(flags), {0, 1, 2})
        self.assertEqual(set(proposals), {1})
        revised = [proposals.get(i, p) for i, p in enumerate(roofs)]
        self.assertTrue(sh.coverage_is_valid(revised))
        self.assertTrue(sh.union_all(roofs).equals(sh.union_all(revised)))
        self.assertTrue(revised[1].equals(box(6, 0, 10, 8)))
        self.assertEqual([p.wkb for p in roofs], raw)
        self.assertEqual(review_walls(revised), ({}, {}))

    def test_unsafe_changes_are_flags_only(self):
        cases = [
            (box(0, 0, 5, 8), box(5.01, 0, 10, 8)),  # a possible alley
            (box(0, 0, 5, 8), box(4.98, 7.99, 10, 12)),  # corner
            (box(0, 0, 5, 8), box(0, 0, 5, 8)),  # duplicate
            (box(0, 0, 5, 8), box(4.9, 0, 6, 8)),  # >5% area
            (box(0, 0, 20, 8), box(19.7, 0, 30, 8)),  # >22 cm displacement
            (box(0, 0, 10, 8), box(3, -1, 5, 9)),  # split
        ]
        for polys in cases:
            with self.subTest(polys=polys):
                flags, proposals = review_walls(polys)
                self.assertTrue(flags)
                self.assertFalse(proposals)

    @unittest.skipUnless(
        can_clean, "Coverage clean requires Shapely 2.2 with GEOS 3.14"
    )
    def test_reject_entire_unsafe_group_but_keep_independent_group(self):
        roofs = [
            box(0, 0, 5, 8),
            box(4.98, 0, 8, 8),
            box(8.01, 0, 12, 8),
            box(30, 0, 35, 8),
            box(34.98, 0, 38, 8),
        ]
        flags, proposals = review_walls(roofs)
        self.assertEqual(set(flags), set(range(5)))
        self.assertEqual(set(proposals), {4})

    def test_validation_without_cleaner(self):
        with (
            patch.object(sh, "coverage_clean", None, create=True),
            patch.dict(os.environ, TANDEM_LANGUAGE="es"),
        ):
            flags, proposals = review_walls([box(0, 0, 5, 8), box(4.98, 0, 9, 8)])
        self.assertEqual(set(flags), {0, 1})
        self.assertIn("medianera", flags[0])
        self.assertFalse(proposals)
