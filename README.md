# OSM Tandem

Choose a neighborhood and ask an AI agent to trace its buildings. Open the draft in your browser, correct the outlines and tags, then decide what to keep for OpenStreetMap.

## Run Tandem

In Tandem, choose **Connect agent → Copy prompt**. Paste it into a signed-in [Claude Code](https://code.claude.com/docs/en/cli-reference), [Codex](https://developers.openai.com/codex/cli/) or [Gemini CLI](https://geminicli.com/docs/cli/) session on the same computer. Keep the tab open. If prompted, review the setup commands and allow the browser to connect locally.

The prompt asks your CLI to set up a temporary copy of Tandem with Python 3.11+. The tab connects automatically. When you choose **Start mapping**, Tandem starts a new job with the selected CLI and returns the draft here. Your conversation history stays separate.

<details>
<summary>Local installation and manual connection</summary>

To run the whole app locally, activate a Python 3.11+ virtual environment and run

```sh
git clone https://github.com/nlebovits/osm-tandem.git
cd osm-tandem
python -m pip install -r requirements.txt
python scripts/serve.py
```

Open [Tandem](http://127.0.0.1:8000/ui/) and keep the terminal open. The local page connects directly. The agent needs vision, file access and permission to run the Python tools. Network access determines which additional sources it can find.

For manual pairing with a trusted hosted UI, run `python scripts/serve.py --origin https://your-tandem-host.example` with that site's exact origin. Under **Connect agent → Manual connection**, enter the server address and printed pairing code. If your browser blocks local connections from a hosted page, open the local UI instead.

The automatic prompt contains a fingerprint. The corresponding key stays in the tab's memory. Reloading the page requires a fresh prompt. The helper listens on loopback and exits after 15 minutes without contact or an active job. A manually started server runs until you stop it.

</details>

## Map an area

1. **Find a place.** Type a neighborhood name or paste coordinates. Draw the boundary and choose **Finish**, or import a WGS84 GeoJSON polygon.
2. **Choose imagery.** Keep the current Esri view, open a GeoTIFF or add an imagery URL. You can attach dated history and cloud-masked Sentinel-2 NDVI. The same [mapping instructions](SKILL.md) apply everywhere. The agent looks for additional sources, checks alignment and uses the best available evidence for each part of the area.
3. **Run an agent.** Add optional instructions and choose **Run**. Check the agent, model and effort, then choose **Start mapping**. Leave the tab open. The runner accepts one task at a time, up to 512 MiB and one hour.
4. **Review.** Every returned footprint starts pending. Check coverage, shared walls, missing roofs, duplicates and tags. Export approved outlines for your mapping editor.

We developed this method mostly with frontier agents, usually Astra 6.3 at extra-high effort. Try other models and effort settings on a familiar block. Expect results to vary with the agent, available imagery and local conditions. We have no accuracy guarantee or controlled comparison across models.

**Without a runner**, choose **Export task for a chat or CLI**. Give the ZIP and copied prompt to a vision-capable coding agent. Open the returned `reviewed.tandem.json` with **Open draft**. The ZIP includes the boundary, notes, selected inputs, skill and scripts. You can run just the static editor with `python -m http.server 8000 --bind 127.0.0.1`.

## Install from GitHub

The ZIP works on its own. For repeated use, clone the repository into your agent’s personal skills directory. For a standalone installation, run one of these commands in a macOS or Linux terminal, then start a new session. The runner already includes the skill.

**[Codex](https://developers.openai.com/codex/skills/)**

```sh
git clone --depth 1 https://github.com/nlebovits/osm-tandem.git "$HOME/.agents/skills/osm-tandem"
```

**[Claude Code](https://code.claude.com/docs/en/skills)**

```sh
git clone --depth 1 https://github.com/nlebovits/osm-tandem.git "$HOME/.claude/skills/osm-tandem"
```

**[Gemini CLI](https://geminicli.com/docs/cli/skills/)**

```sh
git clone --depth 1 https://github.com/nlebovits/osm-tandem.git "$HOME/.gemini/skills/osm-tandem"
```

Ask the agent to use `osm-tandem` in a fresh workspace with your boundary and imagery. It can install the Python dependencies there with `python -m pip install -r requirements.txt` using the requirements file in the task or installation. To change the defaults for your team, fork the repo, edit [the mapping instructions](SKILL.md) and substitute your fork’s URL.

## Choose imagery

- **Esri World Imagery** is the initial background. A task can include a georeferenced crop of the visible map with the capture date left unknown. Large selections can lose detail at the screen zoom. Work a block at a time for sharper views. Verify that each source permits the intended processing and sharing.
- **Your orthophoto.** Choose **Open GeoTIFF**. Use an 8-bit RGB GeoTIFF with a registered EPSG code. Enter its source and capture date if known. Starting a run sends the original file and selected attachments to your runner. For a manual ZIP, choose whether to include the original.
- **Remote imagery.** Paste a public HTTPS cloud optimized GeoTIFF or STAC URL, or choose [Philadelphia](https://data.source.coop/nlebovits/phl-aerial-imagery/catalog.json). The browser reads visible image windows and chooses overviews by zoom. Use RGB assets with browser-readable CORS headers, HTTP range requests and a supported compression. Large static collections need a GeoParquet item index with geographic bounding boxes and item filenames matching their IDs. The ZIP references intersecting items. Verify permissions, especially for collections marked proprietary.
- **Open aerial imagery.** Choose **Imagery → Try the Pergamino drone photo** to draw inside the open sample. Elsewhere, **Layers → Find aerial imagery** can search OpenAerialMap. The agent can use other dated sources or ask you for a GeoTIFF if coverage is missing.

Search suggestions use Photon after a pause in typing. Coordinate searches stay local. The optional aerial search sends the bounding box to HOT. The browser loads readers from jsDelivr on demand and may look up an unfamiliar EPSG code. Online basemaps receive visible tile requests. OSM streets are opt-in. The editor and scripts make no Overpass requests. Use one local OSM extract for a project.

## Compare and edit

[Rosario](http://127.0.0.1:8000/ui/?example=rosario/337) compares a saved OpenStreetMap snapshot with an AI draft traced on 2024 Esri imagery. The OSM side uses the 2022 IGN photo. The current Esri preview may have changed since tracing. Choose **First pass** to see how historical review changed the draft.

[Pergamino](http://127.0.0.1:8000/ui/?example=pergamino/W) pairs AI traces from open drone photography with AI traces from coarser Esri satellite imagery. **Swipe** moves the divider between the two backgrounds. **Satellite** shows the recorded Esri Wayback release. **Overlay** places both sets of outlines on that satellite image. Only the draft is editable. Dashed edges mark uncertainty.

Use **Layers → Show footprints** to inspect the imagery alone. **Import reference GeoJSON** adds existing buildings for comparison. In **Footprint review**, filter the queue and choose **Next** or use the arrow keys. The progress bar counts approvals and rejections. Drag a corner, click an edge midpoint to add a vertex or right-click a corner to remove it. To split or merge roofs, reject the old outlines and draw replacements. Geometry and tag edits return a roof to pending. **Return to queue** goes back to the area map and leaves that roof pending. Choose **Mark pending** to reopen a decision.

- **Save work** downloads a portable JSON session with the photo, comparison layers, edited outlines, tags, notes and decisions. Reopen it under **Open**. Save before reloading or closing the tab. The editor keeps unsaved changes in memory.
- **Help → Quick tour** replays the three steps. **Don’t show again** remembers your preference in this browser.
- **Export** downloads GeoJSON for the boundary, every draft with review notes, or only approved polygons with their OSM tags. The editor never uploads to OSM.
- To discuss an example, select a roof and copy the URL. It opens the original roof for anyone with access to the same deployment. Your edits stay local.

## How we developed it

These are visual experiments in Argentina. **Examples** opens [all 39 saved maps](examples/index.json) in the same editor.

- **[Los Hornos](examples/los-hornos/)** — We divided Ex Club Planeadores into 49 sections, traced roofs and used shadows and vegetation to check ambiguous patches. A single Sentinel-2 pixel can cover several small roofs.
- **[Papa Francisco](examples/papa-francisco/)** — Comparing five dates helped us distinguish extensions from separate roofs. In 2026 the first pass drew 444 polygons. Historical review suggested 497 roofs. We kept the original geometry where we couldn't see a dividing line. [Original time series](https://papa-francisco.lebovitsnissim.chatgpt.site)
- **[Rosario](examples/rosario/)** — We kept OSM out of the drawing pass, then compared 500 reviewed outlines with 389 OSM features across 12 areas. In many cases I preferred the agent's outline when I looked at the imagery. That's a visual judgment. Counts alone can't establish accuracy. [Original comparison](https://rosario-footprints.lebovitsnissim.chatgpt.site)
- **[Pergamino](examples/pergamino/)** — Comparing satellite and drone traces across nine blocks exposed systematic image shifts. We added alignment checks and a second look at faint roof extensions and shadows.
- **[Across Argentina](examples/argentina/)** — We repeated the exercise on 12 more blocks. Compare the independent readings, especially where neighboring roofs touch. Even the aerial readings disagree on some splits.

## Sources and contributions

The examples are for inspection. IGN Argentina and [OpenAerialMap](https://openaerialmap.org/) supplied the cropped, aligned aerial views. Each map links to its source and identifies the provider and license where available. OpenAerialMap examples retain their [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) or [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) terms. Rosario includes a snapshot © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under the ODbL. The experiments also used Esri World Imagery, Wayback, ReNaBaP boundaries and modified Copernicus Sentinel data. The viewer requests [Esri imagery](https://wiki.openstreetmap.org/wiki/Esri) on screen. The repository contains no Esri tiles. Los Hornos and Papa Francisco open as vector maps.

Before contributing, check source permissions, consult the local community and read the OSM [import guidelines](https://wiki.openstreetmap.org/wiki/Import/Guidelines) and [automated edits code of conduct](https://wiki.openstreetmap.org/wiki/Automated_Edits_code_of_conduct). Use an OSM editor to preserve existing objects and history. **Inspect this location in iD** opens the map at the current position. It sends no draft geometry.
