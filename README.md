# OSM Tandem

Choose a neighborhood and ask an AI agent to trace its buildings. Open the draft in your browser, correct the outlines and tags, then decide what to keep for OpenStreetMap.

## Map an area

From the repository root, run `python -m http.server 8000 --bind 127.0.0.1` and open [Tandem](http://127.0.0.1:8000/ui/). The editor is a static site. It needs no build or API key.

1. **Area.** Search for a place or paste latitude and longitude. Choose **Draw boundary**, click the corners and select **Finish**. You can also import a WGS84 GeoJSON polygon. For a first run, draw a small area inside the starting drone photo in Pergamino.
2. **Agent.** Add optional instructions, such as a target date or how to handle attached roofs. Select **Download agent task**. Attach the ZIP to an agent with vision, file access and Python 3.11+, or unzip it in the agent’s workspace. Copy the prompt from Tandem and send it to the agent.
3. **Review.** Choose **Open draft** and load `reviewed.tandem.json`. Check shared walls, missing roofs, duplicates and tags. Add existing buildings with **Layers → Add reference GeoJSON**. Export the approved outlines for your mapping editor.

The ZIP includes the boundary, your instructions, [SKILL.md](SKILL.md), the [scripts](scripts/) and Python requirements. The lead agent divides the area into overlapping views and coordinates tracing and historical review. Agents without delegation can run the passes sequentially. The browser prepares the task and edits the result. Your agent runs separately.

## Install from GitHub

The ZIP works on its own. For repeated use, clone the repository into your agent’s personal skills directory. Run one of these commands in a macOS or Linux terminal, then start a new session.

**[Codex](https://developers.openai.com/codex/skills/)**

```sh
git clone --depth 1 https://github.com/nlebovits/osm-tandem.git "$HOME/.agents/skills/osm-tandem"
```

**[Claude Code](https://code.claude.com/docs/en/skills)**

```sh
git clone --depth 1 https://github.com/nlebovits/osm-tandem.git "$HOME/.claude/skills/osm-tandem"
```

Ask the agent to use `osm-tandem` in a fresh workspace with your boundary and imagery. It can install the Python dependencies there with `python -m pip install -r requirements.txt` using the requirements file in the task or installation. To change the defaults for your team, fork the repo, edit [the mapping instructions](SKILL.md) and substitute your fork’s URL.

## Choose imagery

- **Esri World Imagery** opens for place searches. It provides visual context for drawing and checking edits. The task records the selected background and excludes map tiles. Your agent needs imagery it can process.
- **Your orthophoto.** Choose **Imagery → Use a local orthophoto**. Use an 8-bit RGB GeoTIFF with a registered EPSG code. Enter its source and capture date, then include the original in the ZIP or provide it separately. The file stays local until you share it.
- **Remote imagery.** Paste a public HTTPS cloud optimized GeoTIFF or STAC URL, or choose [Philadelphia](https://data.source.coop/nlebovits/phl-aerial-imagery/catalog.json). The browser reads visible image windows and chooses overviews by zoom. Use RGB assets with browser-readable CORS headers, HTTP range requests and a supported compression. Large static collections need a GeoParquet item index with geographic bounding boxes and item filenames matching their IDs. The ZIP references intersecting items. Verify permissions, especially for collections marked proprietary.
- **Open aerial imagery.** The starting photo is bundled for selections inside its coverage. Elsewhere, **Layers → Find aerial imagery** can search OpenAerialMap. The agent can use other dated sources or ask you for a GeoTIFF if coverage is missing.

Place names go to Photon on submission. The optional aerial search sends the bounding box to HOT. The browser loads readers from jsDelivr on demand and may look up an unfamiliar EPSG code. Online basemaps receive visible tile requests. OSM streets are opt-in. The editor and scripts make no Overpass requests. Use one local OSM extract for a project.

## Compare and edit

[Rosario](http://127.0.0.1:8000/ui/?example=rosario/337) compares a saved OpenStreetMap snapshot with an AI draft traced on 2024 Esri imagery. The OSM side uses the 2022 IGN photo. The current Esri preview may have changed since tracing. Choose **First pass** to see how historical review changed the draft.

[Pergamino](http://127.0.0.1:8000/ui/?example=pergamino/W) pairs AI traces from open drone photography with AI traces from coarser Esri satellite imagery. **Swipe** moves the divider between the two backgrounds. **Satellite** shows the recorded Esri Wayback release. **Overlay** places both sets of outlines on that satellite image. Only the draft is editable. Dashed edges mark uncertainty.

Use the gold **Next roof** button or drag the review slider to jump to an outline. Bar heights show roof area within the filtered queue. For large queues, each bar shows the largest roof in its group. Drag a corner, click an edge midpoint to add a vertex or right-click a corner to remove it. To split or merge roofs, reject the old outlines and draw replacements. Geometry and tag edits return a roof to pending. **Return to queue** goes back to the area map and leaves that roof pending. Choose **Mark pending** to reopen a decision.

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
