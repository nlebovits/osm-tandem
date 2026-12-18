"""Contract tests for the public output of all three supported CLIs."""

import json
import socket
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import serve
from transcript import Transcript, clean


class TranscriptTests(unittest.TestCase):
    def events(self, agent, *lines):
        entries = []
        stream = Transcript(agent, entries.append)
        for line in lines:
            stream.feed(json.dumps(line))
        stream.flush()
        return entries

    def test_command_flags(self):
        with patch("serve.shutil.which", return_value="installed"):
            for agent in serve.AGENTS:
                command = serve.command(agent, "", "", stream=True)
                self.assertIn("--json" if agent == "codex" else "stream-json", command)
                self.assertEqual("--verbose" in command, agent == "claude")
                self.assertEqual(command[-1], serve.PROMPT)

    def test_claude_public_blocks_only(self):
        rows = self.events(
            "claude",
            {"type": "system", "apiKeySource": "private"},
            {
                "type": "user",
                "message": {"content": [{"type": "text", "text": "private"}]},
            },
            {
                "type": "assistant",
                "parent_tool_use_id": "fork1",
                "message": {
                    "content": [
                        {"type": "thinking", "thinking": "private"},
                        {"type": "text", "text": "Inspecting scene A."},
                        {
                            "type": "tool_use",
                            "id": "a",
                            "name": "Bash",
                            "input": {"command": "ls work/", "env": "private"},
                        },
                    ]
                },
            },
            {
                "type": "user",
                "parent_tool_use_id": "fork1",
                "message": {
                    "content": [
                        {
                            "type": "tool_result",
                            "tool_use_id": "a",
                            "is_error": True,
                            "content": [
                                {"type": "text", "text": "File missing"},
                                {"type": "image", "data": "private"},
                            ],
                        }
                    ]
                },
            },
            {
                "type": "assistant",
                "message": {"content": [{"type": "text", "text": "Done."}]},
            },
            {"type": "result", "result": "Done."},
        )
        self.assertEqual(
            [x["text"] for x in rows],
            ["Inspecting scene A.", "ls work/", "File missing", "Done."],
        )
        self.assertEqual(rows[1]["label"], rows[2]["label"])
        self.assertEqual(rows[2]["kind"], "error")
        self.assertEqual(rows[2]["worker"], 1)
        self.assertNotIn("private", json.dumps(rows))

    def test_codex_command_result_and_message(self):
        call = {"id": "i1", "type": "command_execution", "command": "python check.py"}
        rows = self.events(
            "codex",
            {
                "type": "item.completed",
                "item": {"type": "reasoning", "text": "private"},
            },
            {"type": "item.started", "item": call},
            {
                "type": "item.completed",
                "item": dict(call, exit_code=2, aggregated_output="Image not found"),
            },
            {
                "type": "item.completed",
                "item": {"type": "agent_message", "text": "I’ll check the crop."},
            },
            {"type": "turn.failed", "error": {"message": "Rate limited"}},
        )
        self.assertEqual(
            [r["kind"] for r in rows], ["tool", "error", "message", "error"]
        )
        self.assertEqual(rows[1]["text"], "Image not found")
        self.assertIn("exit 2", rows[1]["label"])
        self.assertNotIn("private", json.dumps(rows))

    def test_gemini_chunks_and_failure(self):
        message = {"type": "message", "role": "assistant", "delta": True}
        rows = self.events(
            "gemini",
            {"type": "message", "role": "user", "content": "private"},
            dict(message, content="Checking "),
            dict(message, content="dates."),
            {
                "type": "tool_use",
                "tool_name": "read_file",
                "tool_id": "1",
                "parameters": {"file_path": "job.json"},
            },
            {
                "type": "tool_result",
                "tool_id": "1",
                "status": "success",
                "output": "9 tiles",
            },
            {"type": "error", "severity": "warning", "message": "Retrying"},
            {"type": "result", "status": "error", "error": {"message": "Timed out"}},
        )
        self.assertEqual(
            [x["text"] for x in rows],
            ["Checking dates.", "job.json", "9 tiles", "Retrying", "Timed out"],
        )
        self.assertEqual(rows[-1]["kind"], "error")

    def test_redact_and_bound(self):
        text = clean(
            "\x1b[31mWarning\x1b[0m Authorization: Bearer abc.xyz\nAPI_KEY=private https://u:p@host/?sig=private"
        )
        for value in ("\x1b", "private", "abc.xyz", "u:p"):
            self.assertNotIn(value, text)
        self.assertIn("Warning", text)
        self.assertLess(len(clean("a " * 100000)), 8300)

    def test_failure_retains_messages_and_diagnostics(self):
        program = """import sys,json
print(json.dumps({'type':'assistant','message':{'content':[{'type':'text','text':'Opening target.tif'}]}}),flush=True)
print('warning: missing auxiliary file',file=sys.stderr)
print(json.dumps({'type':'result','is_error':True,'result':'Tool permission denied'}))
sys.exit(1)
"""
        connection, peer = socket.socketpair()
        with TemporaryDirectory() as directory, connection, peer:
            work = Path(directory)
            (work / "request.json").write_text("{}")
            (work / "boundary.geojson").write_text(
                '{"type":"Polygon","coordinates":[[[0,0],[1,0],[0,1],[0,0]]]}'
            )
            events = []
            with (
                patch.object(
                    serve, "command", return_value=[sys.executable, "-c", program]
                ),
                self.assertRaisesRegex(ValueError, "exit 1"),
            ):
                serve.execute(work, connection, "claude", "", "", events.append)
            output = [r["text"] for r in events if r["type"] == "output"]
            self.assertCountEqual(
                output,
                [
                    "Opening target.tif",
                    "warning: missing auxiliary file",
                    "Tool permission denied",
                ],
            )
