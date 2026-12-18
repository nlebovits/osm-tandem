"""The local server accepts data from the ZIP and uses its own trusted tools."""

import io
import json
import shutil
import subprocess
import sys
import unittest
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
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
            data.writestr("SKILL.md", "untrusted instructions")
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

    @unittest.skipUnless(
        shutil.which("node"), "Install Node.js to test browser task packaging"
    )
    def test_browser_task_contains_locked_tools(self):
        node = shutil.which("node")
        task = subprocess.run(  # noqa: S603 - fixed test script, no external arguments.
            [node, str(serve.ROOT / "tests/browser_task.mjs")],
            check=True,
            capture_output=True,
            timeout=20,
        )
        with zipfile.ZipFile(io.BytesIO(task.stdout)) as archive:
            request = json.loads(archive.read("request.json"))
            self.assertEqual(request["language"], "es")
            self.assertEqual(request["mapperInstructions"], "Revisá los aleros.")
            for name in serve.JOB_FILES:
                self.assertEqual(archive.read(name), (serve.ROOT / name).read_bytes())

    def test_run_requires_local_origin_and_session_token(self):
        request = SimpleNamespace(
            server=SimpleNamespace(host="127.0.0.1:8000"), headers={}
        )
        for origin, key, expected in [
            ("https://example.org", serve.TOKEN, False),
            ("http://127.0.0.1:8000", "", False),
            ("http://127.0.0.1:8000", serve.TOKEN, True),
        ]:
            request.headers = {"Origin": origin, "X-Tandem-Run": key}
            self.assertEqual(serve.Handler.authenticated(request), expected)

    def test_cli_allowlist(self):
        with patch("serve.shutil.which", return_value="installed"):
            for agent in serve.AGENTS:
                command = serve.command(agent, "", "", stream=True)
                self.assertEqual(command[0], agent)
                self.assertEqual(command[-1], serve.PROMPT)
                self.assertIn("./SKILL.md", serve.PROMPT)
                self.assertIn("Start a job", serve.PROMPT)
            self.assertIn("## Start a job", (serve.ROOT / "SKILL.md").read_text())
            for args in [
                ("shell", "", ""),
                ("codex", "--config", ""),
                ("claude", "", "invalid"),
            ]:
                with self.assertRaises(ValueError):
                    serve.command(*args)
