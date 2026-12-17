# OSM Tandem

Tandem pairs a mapping agent with a human OpenStreetMap mapper. The agent draws building outlines from dated imagery and flags uncertain edges. You compare the outlines with existing maps, reshape them, edit tags and decide which ones to keep.

## Try it in Rosario

From the repository root, start a local server. The editor needs no build or API key.

```sh
python -m http.server 8000 --bind 127.0.0.1
```

Open [the Rosario comparison](http://127.0.0.1:8000/ui/?example=rosario/337). In **Swipe**, drag the divider across a roof. The gold outlines on the left come from OpenStreetMap. AI agents traced the green draft on the right using 2024 Esri satellite imagery. The IGN aerial photo underneath is from 2022. Switch **OSM snapshot** to **First pass** to see what historical review changed. **Overlay** shows both layers together. Only the draft is editable. Dashed edges mark uncertainty.

In [Pergamino](http://127.0.0.1:8000/ui/?example=pergamino/W), the gold outlines come from independent AI readings of high-resolution OpenAerialMap drone imagery. The editable draft comes from Esri satellite imagery. Each example identifies the selected comparison and tracing sources.

Use the gold **Next roof** button or drag the review slider to jump to an outline. Bar heights show roof area within the filtered queue. For large queues, each bar shows the largest roof in its group. Drag a corner, click an edge midpoint to add a vertex or right-click a corner to remove it. To split or merge roofs, reject the old outlines and draw replacements. Geometry and tag edits return a roof to pending. **Return to queue** goes back to the area map and leaves that roof pending. Choose **Mark pending** to reopen a decision.

- **Save work** downloads a portable JSON session with the photo, comparison layers, edited outlines, tags, notes and decisions. Reopen it under **Open**. Save before reloading or closing the tab. The editor keeps unsaved changes in memory.
- **Help → Quick tour** replays the three steps. **Don’t show again** remembers your preference in this browser.
- **Export** downloads GeoJSON for the boundary, every draft with review notes, or only approved polygons with their OSM tags. The editor never uploads to OSM.
- To discuss an example, select a roof and copy the URL. It opens the original roof for anyone with access to the same deployment. Your edits stay local.

## Map your own area

1. Choose **Open** to start a map or import a WGS84 GeoJSON polygon. Use **Draw boundary** on the right to trace an area. Export the boundary. **Layers** can search OpenAerialMap for imagery covering the area.
2. Give a vision-capable coding agent [SKILL.md](SKILL.md), the boundary and a local, dated 8-bit RGB GeoTIFF you can use for this purpose. Include older captures and Sentinel-2 vegetation data when available. Run Python 3.11+ in an environment with `python -m pip install -r requirements.txt`.
3. Ask the agent to follow the skill and return `reviewed.tandem.json`. The [scripts](scripts/) prepare overlapping views, check drawings and assemble them into a map. The agent draws the polygons outside the browser. The skill includes the drawing instructions, file format and commands.
4. Open the session. Add current OSM buildings under **Layers → Add reference GeoJSON**. Check offsets, shared walls, missing roofs, duplicates and existing tags. The editor supports simple draft polygons. Keep multipolygons and holes in the reference layer.

The examples work locally. The optional street map requests visible OSM tiles. The optional aerial search sends the boundary's bounding box to HOT. For a local alternative, install `pyarrow` and run `python scripts/aerial.py boundary.geojson catalog.parquet` against a WGS84 GeoParquet STAC catalog.

## How we developed it

These are visual experiments in Argentina. **Examples** opens [all 39 saved maps](examples/index.json) in the same editor.

- **[Los Hornos](examples/los-hornos/)** — We divided Ex Club Planeadores into 49 sections, traced roofs and used shadows and vegetation to check ambiguous patches. A single Sentinel-2 pixel can cover several small roofs.
- **[Papa Francisco](examples/papa-francisco/)** — Comparing five dates helped us distinguish extensions from separate roofs. In 2026 the first pass drew 444 polygons. Historical review suggested 497 roofs. We kept the original geometry where we couldn't see a dividing line. [Original time series](https://papa-francisco.lebovitsnissim.chatgpt.site)
- **[Rosario](examples/rosario/)** — We kept OSM out of the drawing pass, then compared 500 reviewed outlines with 389 OSM features across 12 areas. In many cases I preferred the agent's outline when I looked at the imagery. That's a visual judgment. Counts alone can't establish accuracy. [Original comparison](https://rosario-footprints.lebovitsnissim.chatgpt.site)
- **[Pergamino](examples/pergamino/)** — Comparing satellite and drone traces across nine blocks exposed systematic image shifts. We added alignment checks and a second look at faint roof extensions and shadows.
- **[Across Argentina](examples/argentina/)** — We repeated the exercise on 12 more blocks. Compare the independent readings, especially where neighboring roofs touch. Even the aerial readings disagree on some splits.

## Sources and contributions

The examples are for inspection. IGN Argentina and [OpenAerialMap](https://openaerialmap.org/) supplied the cropped, aligned aerial views. Each map links to its source and identifies the provider and license where available. OpenAerialMap examples retain their [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) or [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) terms. Rosario includes a snapshot © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under the ODbL. The experiments also used Esri World Imagery, Wayback, ReNaBaP boundaries and modified Copernicus Sentinel data. Esri imagery is excluded from this repository. Los Hornos and Papa Francisco open as vector maps.

Before contributing, check source permissions, consult the local community and read the OSM [import guidelines](https://wiki.openstreetmap.org/wiki/Import/Guidelines) and [automated edits code of conduct](https://wiki.openstreetmap.org/wiki/Automated_Edits_code_of_conduct). Use an OSM editor to preserve existing objects and history. **Inspect this location in iD** opens the map at the current position. It sends no draft geometry.
