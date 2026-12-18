"""Protect the reviewed layers and the original traces when packaging examples."""

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "examples"


class ExampleTests(unittest.TestCase):
    def test_inventory(self):
        index = json.loads((ROOT / "index.json").read_text())
        self.assertEqual(len(index), 39)
        self.assertEqual(len({row["file"] for row in index}), 39)
        ids = [int(row["id"]) for row in index if row["group"] == "rosario"]
        self.assertEqual(ids, sorted(ids))
        total = 0
        for row in index:
            with self.subTest(example=row["file"]):
                data = json.loads((ROOT / row["file"]).read_text())
                self.assertRegex(data["source"], r"^Esri Wayback [0-9]+")
                self.assertIn("history", data["evidence"])
                total += len(data["draft"]["features"])
                if row["file"] == "argentina/R.json":
                    self.assertEqual(data["maxZoom"], 17)
        self.assertEqual(total, 6761)

    def test_history_is_separate_from_geometry(self):
        for year, estimated in [
            (2021, 386),
            (2023, 438),
            (2024, 484),
            (2025, 495),
            (2026, 497),
        ]:
            data = json.loads((ROOT / f"papa-francisco/{year}.json").read_text())
            self.assertEqual(data["reviewedRoofs"], estimated)
            self.assertEqual(len(data["reviewGroups"]), 498)
            self.assertEqual(
                data["evidence"].get("renabapBuildings"), 529 if year == 2023 else None
            )
        self.assertEqual(len(data["draft"]["features"]), 444)
        layers = {layer["kind"]: len(layer["features"]) for layer in data["references"]}
        self.assertEqual(layers, {"structures": 470, "planes": 659, "year": 516})

    def test_rosario_decisions_and_edge_proposals(self):
        decisions = notes = moved = moves = 0
        for path in (ROOT / "rosario").glob("*.json"):
            data = json.loads(path.read_text())
            decisions += len(data["decisions"])
            layers = {layer["name"]: layer for layer in data["references"]}
            notes += sum(
                bool(f["properties"].get("note"))
                for f in layers["First pass"]["features"]
            )
            for feature in data["draft"]["features"]:
                edges = feature["properties"].get("edgeMoves", [])
                moves += len(edges)
                moved += bool(edges)
                self.assertNotIn(
                    feature["properties"].get("status"), ("approved", "accepted")
                )
        self.assertEqual((decisions, notes, moved, moves), (214, 186, 62, 66))
