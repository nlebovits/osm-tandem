"""The local server accepts data from the ZIP and uses its own trusted tools."""

import io
import json
import sys
import unittest
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import serve


class ServerTests(unittest.TestCase):
    def test_task_cannot_supply_executable_code(self):
        boundary = {
            "type": "Polygon",
            "coordinates": [[[0, 0], [1, 0], [0, 1], [0, 0]]],
        }
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as data:
            data.writestr("boundary.geojson", json.dumps(boundary))
            data.writestr("request.json", "{}")
            data.writestr("scripts/tandem.py", "malicious")
            data.writestr("pyproject.toml", "bad")
            data.writestr("uv.lock", "bad")
            data.writestr("../escaped.txt", "bad")
        with TemporaryDirectory() as directory:
            work = Path(directory) / "job"
            work.mkdir()
            serve.prepare_job(archive, work)
            self.assertFalse((work.parent / "escaped.txt").exists())
            for name in serve.JOB_FILES:
                self.assertEqual(
                    (work / name).read_bytes(), (serve.ROOT / name).read_bytes()
                )

    def test_cli_allowlist(self):
        with patch("serve.shutil.which", return_value="installed"):
            for agent in serve.AGENTS:
                self.assertEqual(serve.command(agent, "", "")[0], agent)
            for args in [
                ("shell", "", ""),
                ("codex", "--config", ""),
                ("claude", "", "invalid"),
            ]:
                with self.assertRaises(ValueError):
                    serve.command(*args)
