"""Translate documented CLI events to a small, read-only browser transcript."""

import json
import re
from collections import defaultdict

# Never relay a raw JSON event. It can contain prompts, model internals, images
# and credentials alongside the public message.
ANSI = re.compile(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|$))")
SECRET = re.compile(
    r"""(?ix)(?:\b(?:authorization|x-api-key|[\w-]*(?:api[_-]?key|token|password|secret|signature|credential)|cookie|sig)\b"""
    r"""["']?\s*(?:[:=]\s*|\s+)["']?(?:bearer\s+|basic\s+)?)[^"'\s&,;]+"""
)
KEY = re.compile(
    r"\b(?:sk-[a-zA-Z0-9_-]{12,}|gh[pousr]_\w{12,}|github_pat_\w{12,}|AIza[\w-]{25,}|AKIA[A-Z0-9]{16})"
)
URL_AUTH = re.compile(r"(https?://)[^/\s]+@")
DATA = re.compile(r"(?:[a-zA-Z0-9+/]{300,}={0,2})")


def clean(value):
    """Best-effort redaction, plus bounds on individual displayed entries."""
    if not isinstance(value, str):
        return ""
    text = (
        ANSI.sub("", value[:65536])
        .replace("\x00", "")
        .encode("utf-8", "replace")
        .decode("utf-8")
    )
    if "PRIVATE KEY-----" in text:
        return "[private key omitted]"
    text = SECRET.sub("[redacted]", text)
    text = KEY.sub("[redacted]", URL_AUTH.sub(r"\1[redacted]@", text))
    text = DATA.sub("[data omitted]", text).strip()
    if len(text) > 8192:
        text = text[:6144] + "\n[…]\n" + text[-2048:]
    if len(value) > 65536:
        text += "\n[…]"
    return text


def visible_text(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            b["text"]
            for b in content
            if isinstance(b, dict)
            and b.get("type") == "text"
            and isinstance(b.get("text"), str)
        )
    return ""


def action(args):
    # Omit prompts, environment variables, file bodies and arbitrary tool inputs.
    if isinstance(args, dict):
        for key in (
            "command",
            "cmd",
            "file_path",
            "path",
            "query",
            "url",
            "description",
            "pattern",
        ):
            value = args.get(key)
            if isinstance(value, str) and value:
                return value
    return ""


class Transcript:
    def __init__(self, agent, emit):
        self.agent = agent
        self.emit = emit
        self.tools = {}
        self.workers = {}
        self.last_message = ""
        self.pending = ""
        self.counts = defaultdict(int)
        self.private_key = False

    def send(self, kind, body, label="", worker=None):
        text = clean(body)
        if not text and not label:
            return
        entry = {
            "type": "output",
            "kind": kind,
            "text": text,
            "label": clean(label)[:100],
        }
        if worker and isinstance(worker, str):
            entry["worker"] = self.workers.setdefault(worker, len(self.workers) + 1)
        if kind == "message" and not worker:
            self.last_message = text
        self.emit(entry)

    def start_tool(self, key, name, args, worker=None):
        if not isinstance(name, str):
            return
        self.counts[name] += 1
        label = f"{name} #{self.counts[name]}"
        if isinstance(key, str):
            self.tools[key] = label
        self.send("tool", action(args), label, worker)

    def end_tool(self, key, output, failed=False, worker=None):
        label = self.tools.pop(key, "") if isinstance(key, str) else ""
        self.send("error" if failed else "result", visible_text(output), label, worker)

    def flush(self):
        if self.pending:
            self.send("message", self.pending)
            self.pending = ""

    def feed(self, line, stderr=False):
        if stderr:
            # Keep diagnostics, but never dump a structured debug trace.
            if "-----BEGIN " in line and "PRIVATE KEY-----" in line:
                self.private_key = True
            if self.private_key:
                if "-----END " in line and "PRIVATE KEY-----" in line:
                    self.private_key = False
                return
            if not line.lstrip().startswith(("{", "[{", '["')):
                self.send("diagnostic", line)
            return
        try:
            event = json.loads(line)
        except (ValueError, RecursionError):
            return
        if not isinstance(event, dict):
            return
        kind = event.get("type")
        if self.agent == "claude":
            self.claude(kind, event)
        elif self.agent == "codex":
            self.codex(kind, event)
        elif self.agent == "gemini":
            self.gemini(kind, event)

    def claude(self, kind, event):
        worker = event.get("parent_tool_use_id")
        if kind in ("assistant", "user"):
            message = event.get("message")
            if not isinstance(message, dict) or not isinstance(
                message.get("content"), list
            ):
                return
            for b in message["content"]:
                if not isinstance(b, dict):
                    continue
                tag = b.get("type")
                if kind == "assistant" and tag == "text":
                    self.send("message", b.get("text"), worker=worker)
                elif kind == "assistant" and tag == "tool_use":
                    self.start_tool(b.get("id"), b.get("name"), b.get("input"), worker)
                elif kind == "user" and tag == "tool_result":
                    self.end_tool(
                        b.get("tool_use_id"),
                        b.get("content"),
                        b.get("is_error"),
                        worker,
                    )
        elif kind == "result":
            text = event.get("result")
            if not text and isinstance(event.get("errors"), list):
                text = "\n".join(x for x in event["errors"] if isinstance(x, str))
            if event.get("is_error") or clean(text) != self.last_message:
                self.send(
                    "error" if event.get("is_error") else "message", text, worker=worker
                )
        elif kind == "system" and event.get("subtype") in (
            "permission_denied",
            "api_retry",
        ):
            self.send(
                "diagnostic",
                event.get("message") or event.get("tool_name"),
                event["subtype"],
                worker,
            )

    def codex(self, kind, event):
        if kind in ("turn.failed", "error"):
            error = event.get("error")
            self.send(
                "error",
                error.get("message")
                if isinstance(error, dict)
                else event.get("message"),
            )
            return
        item = event.get("item")
        if kind not in (
            "item.started",
            "item.updated",
            "item.completed",
        ) or not isinstance(item, dict):
            return
        tag = item.get("type")
        key = item.get("id")
        complete = kind == "item.completed"
        if tag == "agent_message" and complete:
            self.send("message", item.get("text"))
        elif tag == "error":
            self.send("error", item.get("message"))
        elif tag in (
            "command_execution",
            "mcp_tool_call",
            "tool_call",
            "collab_tool_call",
            "web_search",
        ):
            if not isinstance(key, str):
                return
            if key not in self.tools:
                self.start_tool(
                    key,
                    item.get("tool") or tag.removesuffix("_execution"),
                    item.get("arguments") or item,
                )
            if kind == "item.updated" and item.get("progress"):
                self.send("diagnostic", item["progress"], self.tools.get(key, ""))
            if complete:
                code = item.get("exit_code")
                failed = item.get("status") in (
                    "failed",
                    "interrupted",
                ) or code not in (0, None)
                out = item.get("aggregated_output")
                if isinstance(item.get("error"), dict):
                    out = item["error"].get("message")
                elif isinstance(item.get("result"), dict):
                    out = item["result"].get("content")
                if isinstance(code, int):
                    self.tools[key] = f"{self.tools.get(key, '')} · exit {code}"
                self.end_tool(key, out, failed)
        elif (
            tag == "file_change" and complete and isinstance(item.get("changes"), list)
        ):
            for change in item["changes"]:
                if isinstance(change, dict):
                    self.send(
                        "error" if item.get("status") == "failed" else "result",
                        change.get("path"),
                        change.get("kind") or "file",
                    )

    def gemini(self, kind, event):
        if kind == "message" and event.get("role") == "assistant":
            text = event.get("content")
            if not isinstance(text, str):
                return
            if event.get("delta"):
                self.pending += text
                if "\n" in self.pending or len(self.pending) > 4096:
                    self.flush()
            else:
                self.flush()
                if clean(text) != self.last_message:
                    self.send("message", text)
            return
        self.flush()
        error = event.get("error")
        detail = (
            error.get("message") if isinstance(error, dict) else event.get("message")
        )
        if kind == "tool_use":
            self.start_tool(
                event.get("tool_id"), event.get("tool_name"), event.get("parameters")
            )
        elif kind == "tool_result":
            self.end_tool(
                event.get("tool_id"),
                detail or event.get("output"),
                event.get("status") == "error",
            )
        elif kind == "error" or (kind == "result" and detail):
            self.send(
                "diagnostic" if event.get("severity") == "warning" else "error", detail
            )
