"""Exercise the browser's real ZIP/HTTP contract without invoking a paid agent."""

import io
import json
import sys
import threading
import unittest
import zipfile
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import rasterio
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import serve

AREA = {
    "type": "Polygon",
    "coordinates": [
        [
            [-60.6511, -32.9562],
            [-60.65061, -32.9562],
            [-60.65061, -32.9558],
            [-60.6511, -32.9558],
            [-60.6511, -32.9562],
        ]
    ],
}
CORNERS = [[-60.652, -32.955], [-60.65, -32.955], [-60.652, -32.957]]


def task(kind="view", photo=True, corners=None, blank=False):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("boundary.geojson", json.dumps(AREA))
        archive.writestr(
            "request.json",
            json.dumps(
                {
                    "language": "en",
                    "inputs": [],
                    "imagery": {
                        "kind": kind,
                        "file": "view.png",
                        "credit": "Test crop",
                        "date": None,
                        "corners": corners or CORNERS,
                    },
                }
            ),
        )
        if photo:
            image = Image.new("RGB", (256, 256), (90, 110, 80))
            if not blank:
                image.paste((225, 213, 181), (100, 100, 180, 180))
            png = io.BytesIO()
            image.save(png, "PNG")
            archive.writestr("view.png", png.getvalue())
    return data.getvalue()


# Run the actual preparation and assembly commands on a synthetic roof.
FAKE_CLI = """
import sys,json,time
from pathlib import Path
from tandem import main

print(json.dumps({'type':'assistant','message':{'content':[{'type':'text','text':'Opening the map crop.'}]}}),flush=True)
job=Path('work/block-a')
def invoke(*args):
    sys.argv=['tandem.py',*args]
    main()
invoke('prepare','boundary.geojson','work/target.tif',str(job),'--date','unknown','--source','Test crop')
tile=job/'r000c000'
p=Path('progress.txt')
p.write_text('trace')
row={'id':1,'xy':[[290,290],[350,290],[350,360],[290,360]],'uncertain':False}
(tile/'first.json').write_text(json.dumps([row]))
time.sleep(1.3)
p.write_text('review')
row['xy'][0][0]=282
(tile/'reviewed.json').write_text(json.dumps([row]))
invoke('assemble',str(job),'--name','reviewed')
time.sleep(1.3)
"""


class LiveTests(unittest.TestCase):
    def test_bad_crop_stops_before_agent(self):
        for data in (
            task("editor", False),
            task(photo=False),
            task(blank=True),
            task(corners=[[0, 1], [1, 1], [0, 0]]),
        ):
            with TemporaryDirectory() as path, self.assertRaises(ValueError):
                serve.prepare_job(io.BytesIO(data), Path(path))

    def test_crop_and_status(self):
        with TemporaryDirectory() as path:
            work = Path(path).resolve()
            serve.prepare_job(io.BytesIO(task()), work)
            with rasterio.open(work / "work/target.tif") as src:
                self.assertEqual(src.crs.to_epsg(), 3857)
                self.assertEqual(src.tags()["capture"], "unknown")
                self.assertEqual(src.count, 3)
            events = []
            live = serve.Activity(work, events.append)
            progress = work / "progress.txt"
            progress.write_text("arbitrary private logs")
            live.poll()
            self.assertFalse(events)
            progress.write_text("search")
            live.poll()
            live.poll()
            self.assertEqual(events, [{"type": "phase", "phase": "search"}])

    def test_loopback_stream(self):
        with serve.ThreadingHTTPServer(("127.0.0.1", 0), serve.Handler) as server:
            server.host = f"127.0.0.1:{server.server_port}"
            server.prefer = "claude"
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            conn = HTTPConnection(server.host, timeout=30)
            self.addCleanup(conn.close)
            headers = {
                "Accept": "application/x-ndjson",
                "Content-Type": "application/zip",
                "Origin": "http://" + server.host,
                "X-Tandem-Run": serve.TOKEN,
                "X-Tandem-Agent": "claude",
            }
            try:
                with patch("serve.shutil.which", return_value="installed"):
                    conn.request("GET", "/api/agent")
                    data = json.load(conn.getresponse())
                    self.assertEqual(data["agents"], ["claude", "codex", "gemini"])
                    self.assertEqual(data["token"], serve.TOKEN)
                with patch.object(
                    serve,
                    "command",
                    return_value=[
                        sys.executable,
                        "-c",
                        "import sys; sys.path.insert(0,'scripts')\n" + FAKE_CLI,
                    ],
                ) as cli:
                    conn.request("POST", "/api/run", task("editor", False), headers)
                    first = conn.getresponse()
                    self.assertEqual(first.status, 400)
                    first.read()
                    cli.assert_not_called()
                    conn.request("POST", "/api/run", task(), headers)
                    response = conn.getresponse()
                    self.assertEqual(response.status, 200)
                    self.assertEqual(
                        response.getheader("Content-Type"), "application/x-ndjson"
                    )
                    events = [json.loads(line) for line in response]
                    self.assertEqual(events[0]["phase"], "crop")
                    self.assertEqual(
                        events[-1]["type"], "result", events[-1].get("error")
                    )
                    output = [e for e in events if e["type"] == "output"]
                    self.assertEqual(
                        [e["text"] for e in output], ["Opening the map crop."]
                    )
                    self.assertNotIn("Opening the map crop.", json.dumps(events[-1]))
                    tiles = [e for e in events if e["type"] == "tile"]
                    self.assertLess(events.index(output[0]), events.index(tiles[0]))
                    self.assertEqual([e["pass"] for e in tiles], ["first", "reviewed"])
                    self.assertNotEqual(tiles[0]["rings"], tiles[1]["rings"])
                    cli.assert_called_once()
                    final = events[-1]["draft"]["draft"]["features"]
                    self.assertEqual(len(final), 1)
                    self.assertEqual(
                        final[0]["geometry"]["coordinates"], tiles[-1]["rings"]
                    )
                    self.assertEqual(final[0]["properties"]["status"], "pending")
            finally:
                server.shutdown()

    def test_gaps_do_not_create_empty_review(self):
        with TemporaryDirectory() as path:
            work = Path(path).resolve()
            serve.prepare_job(io.BytesIO(task()), work)
            cmd = [
                sys.executable,
                "-c",
                "from pathlib import Path; Path('gaps.txt').write_text('Clouds')",
            ]
            with (
                patch.object(serve, "command", return_value=cmd),
                patch.object(serve.select, "select", return_value=([], [], [])),
            ):
                output = serve.execute(work, None, "claude", "", "")
            self.assertEqual(output, {"blocked": True, "reason": "Clouds"})
