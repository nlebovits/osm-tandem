"""Small artificial scenes. No remote imagery, agents or OSM requests."""

import json
import sys
import unittest
from argparse import Namespace
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import cv2 as cv
import numpy as np
import rasterio
from rasterio.transform import from_origin
from shapely import box, transform
from shapely.geometry import mapping

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import disagreement
import discover
import tandem


def write_raster(path, rgb):
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        width=1000,
        height=1000,
        count=3,
        crs="EPSG:32721",
        transform=from_origin(400000, 6200000, 0.1, 0.1),
        dtype="uint8",
    ) as dst:
        dst.write(rgb.transpose(2, 0, 1))


def scene():
    rng = np.random.default_rng(99)
    rgb = cv.GaussianBlur(
        rng.integers(30, 180, (1000, 1000, 3), dtype="uint8"), (5, 5), 0
    )
    for _ in range(240):
        x, y = rng.integers(0, 1000, 2)
        w, h = rng.integers(14, 86, 2)
        cv.rectangle(
            rgb,
            (x, y),
            (x + w, y + h),
            rng.integers(20, 250, 3).astype(float).tolist(),
            -1,
        )
    cv.rectangle(rgb, (320, 300), (700, 650), (28, 29, 25), -1)
    cv.rectangle(rgb, (350, 330), (670, 620), (238, 234, 201), -1)
    return rgb


class MappingTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.job = root / "job"
        self.tile = self.job / "r000c000"
        area = transform(
            box(400020, 6199920, 400080, 6199980),
            tandem.project(32721, 4326),
            interleaved=False,
        )
        tandem.save(root / "boundary.geojson", mapping(area))
        self.args = Namespace(
            area=root / "boundary.geojson",
            cell=60,
            pad=20,
            pixels=1000,
            date="2026-01-01",
            rgb=root / "target.tif",
            offset=[],
            source="Synthetic test",
            job=self.job,
            history=[],
            ndvi=None,
            ndvi_date=None,
            max_tiles=1,
            registration="auto",
        )
        self.target = scene()
        write_raster(self.args.rgb, self.target)

    def test_alignment_and_non_destructive_suggestions(self):
        for year, (dx, dy, gain) in enumerate(
            [(41, -23, 0.85), (-18, 37, 0.77)], start=2020
        ):
            rgb = (self.target * gain).astype("uint8")
            shifted = cv.warpAffine(
                rgb, np.float32([[1, 0, dx], [0, 1, dy]]), (1000, 1000)
            )
            path = self.job.parent / f"{year}.tif"
            write_raster(path, shifted)
            self.args.history.append(f"{year}-01-01={path}")
        self.args.history.extend([f"2022-01-01={path}", f"2023-01-01={self.args.rgb}"])
        tandem.prepare(self.args)
        report = json.loads(tandem.read(self.tile / "registration.json"))
        self.assertEqual(report["aligned"], ["2020-01-01", "2021-01-01"])
        self.assertGreater(report["persistent_pixels"], 0)
        for day in ("2022-01-01", "2023-01-01"):
            self.assertEqual(report["captures"][day]["status"], "duplicate")
        first = report["captures"]["2020-01-01"]
        self.assertAlmostEqual(first["east_m"], -4.1, delta=0.2)
        self.assertAlmostEqual(first["north_m"], -2.3, delta=0.2)
        roof = {
            "id": "r1",
            "xy": [[353, 330], [667, 330], [667, 620], [353, 620]],
            "uncertain": False,
        }
        for name in ("first", "reviewed"):
            tandem.save(self.tile / f"{name}.json", [roof])
            tandem.assemble(Namespace(name=name, job=self.job))
        initial = json.loads(tandem.read(self.job / "first.tandem.json"))
        review = json.loads(tandem.read(self.job / "reviewed.tandem.json"))
        self.assertEqual(initial["references"], [])
        drafted = review["draft"]["features"][0]
        self.assertEqual(drafted["properties"]["status"], "pending")
        self.assertEqual(
            drafted["geometry"], initial["draft"]["features"][0]["geometry"]
        )
        proposal = review["references"][0]["features"][0]
        self.assertEqual(proposal["properties"]["original"], drafted["geometry"])
        self.assertNotEqual(proposal["geometry"], drafted["geometry"])
        self.assertTrue(
            all(abs(e["offset_m"]) <= 0.45 for e in drafted["properties"]["edgeMoves"])
        )

    def test_default_comparison_from_tiles_preserves_missing_roof(self):
        tandem.prepare(self.args)
        roof = {
            "id": "x",
            "xy": [[300, 300], [400, 300], [400, 400], [300, 400]],
            "uncertain": False,
        }
        tandem.save(self.tile / "first.json", [roof])
        tandem.save(self.tile / "reviewed.json", [])
        tandem.assemble(Namespace(name="reviewed", job=self.job))
        data = json.loads(tandem.read(self.job / "reviewed.tandem.json"))
        self.assertEqual(data["draft"]["features"], [])
        self.assertEqual(data["evidence"]["outlineGroups"][0]["kind"], "0:1")
        self.assertEqual(data["references"][0]["name"], "First pass")
        self.assertEqual(len(data["references"][0]["features"]), 1)
        self.assertFalse((self.job / "first.geojson").exists())

    def test_complete_empty_pass_and_incomplete_pass_are_distinct(self):
        tandem.prepare(self.args)
        meta = json.loads(tandem.read(self.job / "job.json"))
        meta["tiles"].append({"id": "missing"})
        tandem.save(self.tile / "first.json", [])
        self.assertEqual(
            tandem.comparison_source(self.job, meta, None, None, None), (None, None)
        )
        roof = {
            "id": "x",
            "xy": [[300, 300], [400, 300], [400, 400], [300, 400]],
            "uncertain": False,
        }
        tandem.save(self.tile / "reviewed.json", [roof])
        tandem.assemble(Namespace(name="reviewed", job=self.job))
        data = json.loads(tandem.read(self.job / "reviewed.tandem.json"))
        self.assertEqual(data["evidence"]["outlineGroups"][0]["kind"], "1:0")
        self.assertEqual(data["references"][0]["features"], [])
        self.assertTrue(data["draft"]["features"][0]["properties"]["uncertain"])

    def test_frozen_comparison_and_wall_overlay(self):
        tandem.prepare(self.args)

        def roof(key, left, right):
            return {
                "id": key,
                "xy": [[left, 300], [right, 300], [right, 380], [left, 380]],
                "uncertain": False,
            }

        other = self.job / "first.geojson"
        # No comparisons or proposals may leak into the first drawing.
        with self.assertRaises(ValueError):
            tandem.assemble(Namespace(name="first", job=self.job, compare=other))
        tandem.save(
            self.tile / "first.json", [roof("one", 300, 400), roof("missing", 550, 600)]
        )
        tandem.assemble(Namespace(name="first", job=self.job))
        original = other.read_bytes()
        tandem.save(
            self.tile / "reviewed.json",
            [roof("left", 300, 360), roof("right", 359.8, 400)],
        )
        tandem.assemble(Namespace(name="reviewed", job=self.job, compare=other))
        result = json.loads(tandem.read(self.job / "reviewed.tandem.json"))
        self.assertEqual(original, other.read_bytes())
        self.assertEqual(
            result["draft"], json.loads(tandem.read(self.job / "reviewed.geojson"))
        )
        group, miss = result["evidence"]["outlineGroups"]
        self.assertEqual((group["kind"], group["priority"]), ("N:1", 0))
        self.assertEqual(miss["kind"], "0:1")
        self.assertEqual(miss["b"], ["r000c000-missing"])
        for f in result["draft"]["features"]:
            self.assertTrue(f["properties"]["uncertain"])
            self.assertEqual(f["properties"]["status"], "pending")
            self.assertEqual(f["properties"]["reviewPriority"], 0)
            self.assertEqual(f["properties"]["tags"], {"building": "yes"})
        refs = {l["kind"]: l for l in result["references"]}
        self.assertEqual(len(refs["comparison-pass"]["features"]), 2)
        self.assertTrue(
            all(not f["properties"] for f in refs["comparison-pass"]["features"])
        )
        import shapely as sh

        if hasattr(sh, "coverage_clean") and sh.geos_version >= (3, 14):
            layer = refs["wall-proposals"]
            edited = layer["features"][1]
            self.assertEqual(
                edited["properties"]["original"],
                result["draft"]["features"][1]["geometry"],
            )
            self.assertNotEqual(edited["properties"]["original"], edited["geometry"])
        csv = self.job / "checks.csv"
        argv = [
            "disagreement",
            str(self.job / "reviewed.geojson"),
            str(csv),
            "--second",
            str(other),
        ]
        with patch.object(sys, "argv", argv):
            disagreement.main()
            with self.assertRaises(FileExistsError):
                disagreement.main()
        report = json.loads(tandem.read(self.job / "checks.groups.json"))
        self.assertEqual([r["kind"] for r in report], ["N:1", "0:1"])
        self.assertEqual(report[0]["a"], group["a"])

    def test_suspect_shift_suppresses_edge_proposals(self):
        from edges import suggestions

        meta = {
            "tiles": [{"id": "t", "registration": {"persistent_pixels": 60}}],
            "shiftWarnings": [{"tile": "t", "date": "2020-01-01"}],
        }
        with patch("edges.cv.imread", side_effect=AssertionError("unsafe mask read")):
            self.assertIsNone(
                suggestions(
                    self.job,
                    meta,
                    [{"properties": {"tile": "t"}}],
                    [box(0, 0, 3, 4)],
                    None,
                    None,
                )
            )

    def test_single_date_and_missing_tile(self):
        tandem.prepare(self.args)
        pass_args = Namespace(job=self.job, name="reviewed")
        with self.assertRaises(ValueError):
            tandem.assemble(pass_args)
        tandem.save(self.tile / "reviewed.json", [])
        tandem.assemble(pass_args)
        review = json.loads(tandem.read(self.job / "reviewed.tandem.json"))
        self.assertEqual(review["references"], [])
        self.assertEqual(review["evidence"]["history"], [])
        with self.assertRaises(FileExistsError):
            tandem.assemble(pass_args)


class DiscoveryTests(unittest.TestCase):
    def test_acquisition_date_is_not_release_date(self):
        root = "https://metadata.maptiles.arcgis.com/arcgis/rest/services/X/MapServer"
        index = {
            str(i): {"itemTitle": f"Wayback 202{i}-12-01", "metadataLayerUrl": root}
            for i in [3, 4]
        }
        result = {"features": [{"attributes": {"SRC_DATE": 20220601, "SRC_DESC": "A"}}]}
        with patch("discover.fetch", side_effect=[index, result, result]):
            report = discover.wayback(box(1, 1, 2, 2), [])
        self.assertEqual(len(report["candidates"]), 1)
        item = report["candidates"][0]
        self.assertEqual(item["capture"], "2022-06-01")
        self.assertEqual(len(item["releases"]), 2)

    def test_metadata_request_is_bounded(self):
        roi = box(1, 1, 2, 2)
        with patch("discover.fetch", return_value={"features": []}) as fetch:
            discover.stac(
                roi, discover.EARTH_SEARCH, "sentinel-2-l2a", date(2024, 1, 31)
            )
            self.assertEqual(fetch.call_args.kwargs["limit"], 50)
            self.assertEqual(
                fetch.call_args.kwargs["datetime"],
                "2024-01-01T00:00:00Z/2024-03-01T23:59:59Z",
            )
            with self.assertRaises(ValueError):
                discover.stac(roi, "file:///path", "bad", None)
            fetch.assert_called_once()
