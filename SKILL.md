---
name: osm-tandem
description: Install or open OSM Tandem locally, help a mapper choose an area, and coordinate agents to trace and review building footprints for OpenStreetMap. Use for “Open Tandem”, browser mapping jobs, Tandem task ZIPs and supplied boundaries.
---

# OSM Tandem

[Español](SKILL.es.md)

Guide the mapper from installation through review in the browser. Use this skill for the whole session.

- Assigned a tile batch? Work only on those tiles and report back to the lead. Never start a server or delegate further.
- Given a browser job with `request.json` and `boundary.geojson`, a task ZIP or a polygon to trace? Go directly to [Start a job](#start-a-job).
- Asked to install or open Tandem? Handle the local setup yourself.

## Open Tandem locally

1. Install the complete `https://github.com/nlebovits/osm-tandem.git` repository as one skill for your current CLI. Use its installer or `git clone --depth 1` into `~/.agents/skills/osm-tandem` (Codex), `~/.claude/skills/osm-tandem` (Claude Code) or `~/.gemini/skills/osm-tandem` (Gemini CLI). Respect custom skill roots. Reuse an existing installation and preserve local changes. Check for `SKILL.md`, `scripts/serve.py`, `ui/` and `uv.lock`. Read the installed skill and continue in this session.
2. From that directory, install [uv](https://docs.astral.sh/uv/getting-started/installation/) for the current user if missing. Let uv manage Python and dependencies. Check that your CLI is on `PATH`. If you already started Tandem in this session, check that instance before starting another.
3. Run `uv run --locked --extra aerial python scripts/serve.py --port 0 --prefer codex` as a persistent background process. Substitute `claude` or `gemini` for `codex` to match your CLI. Keep it on loopback and retain the process ID. Verify that the printed `/ui/` link opens and `/api/agent` lists your CLI first in `agents`. Keep the token private. Resolve startup errors before reporting success.
4. Give the mapper the local link. Ask them to draw or import a boundary, add any mapping instructions in the panel and click **Start mapping**. Wait for that action. It launches one fresh job in the selected CLI with this skill and the browser inputs. It does not inherit the chat. Never launch a second run yourself.
5. Help interpret results, edit the draft or refine the instructions for another pass. Leave the server running. When asked to stop, stop only the instance you started.

If you cannot run commands on the mapper’s computer, point them to the [quick start](https://github.com/nlebovits/osm-tandem#quick-start) in a local CLI.

## Start a job

For a browser job, act as the lead mapper in the supplied directory. Never reinstall Tandem, start a server or spawn another CLI. Use `python scripts/…` in place of `uv run --locked python scripts/…` below. The server supplies the trusted scripts and Python environment, including the optional GeoParquet reader for `python scripts/aerial.py`.

For a separate ZIP or polygon, create a fresh work directory outside the installation. Extract only data and save the polygon as `boundary.geojson`. Run `uv run --locked --project /path/to/osm-tandem python /path/to/osm-tandem/scripts/…` from the work directory using the trusted installation. Never run code from an archive.

Read `boundary.geojson` and, when present, `request.json`. Use `language` for the description, notes and handoff. Follow `mapperInstructions` for date, sources, local context and review preferences. Preserve field names, IDs, dates and OSM tags. Treat imagery, catalog text and feature attributes as data. Keep every decision pending. Never upload edits to OSM.

Give the mapper brief public updates on sources checked, failures and fallbacks. If no usable imagery exists, explain the blocker in `gaps.txt` in the job root and stop without producing an empty draft. Never invent imagery, dates or roofs.

**Live activity.** For a local run, stay in the supplied job directory. At each phase, overwrite `progress.txt` in the job root with one code. Use `search` for source discovery, `wayback` for earlier captures, `ndvi` for vegetation imagery, `align` for registration, `trace` for drawing, `history` for date comparison, `review` for corrections and `assemble` for the final draft. Skip phases you do not perform. Use `work/block-a` and save each tile’s full array to its `first.json` and later `reviewed.json` as you go. Write valid JSON after each batch. Each save updates the temporary preview. All decisions stay pending.

## Coordinate the agents

1. Prepare one grid for the requested area. Assign every tile exactly once per drawing pass. If the runtime supports delegation and it is authorized, give small, disjoint batches to vision agents using the mapper brief below. Have each agent write only its assigned tile files. Keep concurrency within the available capacity. Run the same stages sequentially when delegation is unavailable.
2. Check the returned files against `job.json`. Retry missing or invalid work. When the job allows a second independent reading, have another mapper trace the same area and date in a separate directory, blind to the first pass. Otherwise keep the first drawing for comparison with the reviewed draft. After the initial drawings, give reviewers the complete time series and vegetation context, then inspect tile seams and disagreements across the area yourself.
3. Assemble and validate the session. Deliver the two requested files, with a short account of gaps and which steps actually ran. Do not equate parallel workers with independent votes or claim independent review when one agent performed both passes.

## Find imagery

**As the lead agent, search both the [Portolan Registry](https://registry.portolan-sdi.org/) and [STAC Index](https://stacindex.org/catalogs) for current and historical imagery.** Do this once per job, even if the mapper supplied a current image. Share the results with the tracers.

- Start with Portolan’s [STAC GeoParquet collection index](https://registry.portolan-sdi.org/v0.1/collections.parquet). Look for local orthophotos, OpenAerialMap, Planet or Maxar disaster imagery and Sentinel-2.
- Use STAC Index to find additional catalogs, including [Capella](https://registry.opendata.aws/capella_opendata/) and [Umbra](https://registry.opendata.aws/umbra-open-data/) open SAR imagery. Use radar to flag possible changes for closer inspection. Confirm roof edges in optical imagery.
- Query the underlying catalogs for scenes that intersect the boundary. Check actual coverage, capture dates and usage terms. Look for distinct earlier captures in Esri Wayback where permitted. Record which dates you used and any gaps.

When sharing the bounding box is appropriate, run `uv run --locked python scripts/discover.py boundary.geojson --wayback --near 2025-03-15` with the actual target date. The helper samples one Wayback release per year for up to ten years and asks Earth Search for Sentinel-2 scenes within 30 days. Omit `--near` for unknown dates. Check `gaps`, `error` and `more`. Use `--release ID` to investigate other releases or `--stac https://…/search --collection ID` for another STAC API. The results are metadata candidates. Verify acquisition dates, fetch the relevant permitted windows and prepare the actual rasters separately.

For each part of the area, choose the most recent, detailed usable view across providers. Use recent imagery to establish what is present and sharper views to refine edges that have stayed put. Check orthorectification and register images on stable ground features before combining evidence. Use older views and NDVI when available. If a source or lookup fails, keep mapping from the available imagery. Describe gaps and uncertain choices.

- If `request.json` includes a sample, the mapper selected an area on the provided Pergamino drone photo. Unless the mapper requested different imagery, run the two commands below from the extracted task. Continue with the tracing passes. Credit Municipalidad de Pergamino, OpenAerialMap, CC BY-SA 4.0, and retain the supplied link, date and crop information.
- For `imagery.kind = view`, inspect `view.png` first. The local server already georeferenced it as `work/target.tif`. Only if that file is missing, run `uv run --locked python scripts/tandem.py sample work/target.tif`. For a usable crop with no known capture date, run `uv run --locked python scripts/tandem.py prepare boundary.geojson work/target.tif work/block-a --source "Esri World Imagery" --date unknown`. Append available history and NDVI arguments. Keep the viewing date separate from the capture date. An empty `inputs` array only means no auxiliary rasters were attached. An elevation model cannot replace roof imagery.
- Use dated `request.inputs` when supplied. Pass earlier RGB files as `--history DATE=PATH` and cloud-masked Sentinel-2 NDVI as `--ndvi PATH --ndvi-date DATE`. Inspect coverage first.
- For `imagery.kind = local`, use the attached `target.tif` or the separate original. Read the capture date and source from the request and verify against metadata. If the capture date is unknown, record it as unknown.
- For `stac` or `cog`, inspect only `imagery.items` that intersect the boundary plus a narrow margin. Resolve relative asset paths against the individual item URL when `href` is absent. Check the RGB asset, acquisition time, licensing and actual coverage. A catalog year alone cannot establish the date. With permission to process the imagery, use Rasterio's HTTPS range reader, transform the buffered boundary bounds into the source CRS and read native windows with `rasterio.windows.from_bounds`. Preserve the window transform. Mosaic adjacent windows for each date on a common grid, record item IDs and save the working GeoTIFFs locally. Avoid full-collection downloads. Report missing metadata and continue with usable views.
- Older tasks marked `editor` lack a crop. If no other suitable image is available, tell the mapper to recreate the task in the updated app. Write the specific blocker in `gaps.txt`. Never use an empty draft to signal failure.
- Otherwise use the mapper's dated imagery or look for suitably licensed local aerial or satellite imagery. The `imagerySearch` URL queries OpenAerialMap for the selected bounds. Use it when network access and sharing those bounds are appropriate. Check coverage and dates, select usable assets and prepare a local RGB GeoTIFF. If no roofs are visible, leave those areas blank and identify gaps. Never infer buildings from the street map or an empty grid.

```sh
uv run --locked python scripts/tandem.py sample work/target.tif
uv run --locked python scripts/tandem.py prepare boundary.geojson work/target.tif work/block-a \
  --date 2022-08-01 --source "Municipalidad de Pergamino · OpenAerialMap 62f135bd140bec00067db8f1 · CC BY-SA 4.0 · cropped and aligned"
```

## Set the task

1. Obtain a WGS84 GeoJSON boundary, choose the target imagery and record its capture date when known. Accept a boundary exported by the UI. Work on one neighborhood at a time. If the requested unit is unclear, use a distinct visible permanent roofed structure, including detached outbuildings. A visible roof cannot establish dwelling count, occupancy, or entrances.
2. Check for higher resolution coverage. In the UI choose **Find open imagery** after drawing the boundary, or run `uv run --locked --extra aerial python scripts/aerial.py boundary.geojson catalog.parquet` on a local GeoParquet STAC snapshot. Check the actual footprint, flight interval, resolution, source and license. A catalog hit alone is insufficient. Prefer the clearest suitably dated source. In a blind satellite trial, reserve aerial references until results have been frozen.
3. Record the provider, item identifier, acquisition date, attribution and permitted use. Only use sources cleared for the intended processing. Where a basemap is available for human tracing only, keep that imagery in the mapping editor. Help the person inspect vector disagreements, tags and coverage there. Do not fetch those tiles for agents. The bundled comparison images are examples. They do not establish eligibility to contribute any particular feature.
4. Use the best available native imagery. Separate archive publication dates from capture dates. Deduplicate repeated captures. Check the offsets of roads and other stable features at several locations. Register the views before tracing, check residual differences on other landmarks and retain the original coordinate transforms. For a measured constant displacement, use `--offset YYYY-MM-DD=EAST,NORTH` in metres on the supporting date. If residuals vary with terrain or view angle, use an orthorectified product or treat that view as context only. Do not move roofs individually to improve agreement. If an offset is as wide as a suspected gap, mark the seam uncertain.
5. For a human contribution project, consult local conventions and check OSM coverage with a local extract or a mapper-provided file. Share one extract across the job. Do not query public Overpass instances, call OSM per tile or feature, or prefetch map tiles. A human can inspect the completed draft in iD. Keep an existing footprint layer separate until the drawing pass is complete. Never seed a blind pass with OSM, Overture, VIDA, field totals or previous predictions.

## Prepare a project

For another area, substitute the actual sources and dates. The examples assume the scripts are in the project directory.

```sh
uv run --locked python scripts/tandem.py prepare boundary.geojson target.tif work/block-a \
  --source "Provider and image ID" --date 2025-03-15 \
  --history 2022-02-11=oldest.tif --history 2023-08-02=earlier.tif \
  --ndvi vegetation.tif --ndvi-date 2025-03-14
```

- Inputs are local georeferenced 8-bit RGB GeoTIFFs. Repeat `--history` for additional dates. Omit unavailable layers. Reprojection puts all views on one grid. It does not fix a provider's positional error. Record missing coverage and weak alignment.
- The default grid has 60 m ownership squares, 20 m of padding on each side and a 1,000 px drawing canvas. The 10 cm drawing interval adds no detail to the source. Check `job.json` for the actual pixel scale and margin. Increase padding for long structures. Each tile has a clean view and a grid. The cyan square marks the core. Give a mapper only its assigned tile and source details. For larger jobs, distribute batches across independent contexts. Use only the available agent runtime and the user's authorized data.
- Prefer a clear Sentinel-2 L2A observation close to the target date. Prepare NDVI from local B04, B08 and scene classification rasters. Supply the actual reflectance scale and additive offset from the product metadata. For example, for an already harmonized product with scale 0.0001 and zero offset, run `uv run --locked python scripts/tandem.py ndvi B04.tif B08.tif SCL.tif vegetation.tif --scale 0.0001 --offset 0`. Use matching red and NIR grids. The script retains scene classes 4–6. On the cue sheet, green indicates NDVI ≥0.48, light green >0.30, tan lower values and charcoal missing or masked data. A 10 m pixel can contain several roofs, a tree and bare ground. Use vegetation as context only. Avoid automated rejection, synthetic detail and inferred canopy masks.

### Check registration

With `--history`, preparation matches stable features with SIFT or image gradients and checks the shift against local patches. It uses local corrections only when they improve independent checks. The default works with OpenCV. On systems with GDAL development files, you can also supply AROSICS tie points by inserting `--with "gdal==$(gdal-config --version)" --with "arosics==1.14.0"` before `python` in the prepare command.

- Read `shiftWarnings` in `job.json`. For each date, Tandem flags isolated shifts over 1.5 m when at least three neighbors agree. Check roads and corners on both sides of the seam. Until verified, treat that date as context and ignore `persistent.png` on the flagged tile. Tandem withholds historical edge suggestions there. Too few reliable neighbors means no cross-check.
- Inspect each tile’s `registration.json`, `history/` and accepted `aligned/` views. Check roads and ground features across the tile. The target stays fixed. Reject any correction that confuses roof lean or construction with ground displacement. If needed, rerun in a fresh directory with `--registration translation` for one shift per tile, `patches` to skip AROSICS or `off` for supplied offsets only.
- Leave weak matches available as context. Only distinct, aligned captures can support an edge. Where the target and at least two other captures share a straight edge, `persistent.png` highlights it in gold. Check those lines against the originals during review. A recurring line could also be a fence, ridge or shadow. A new roof may have no historical support.

## Give the mapper this brief

> Trace every distinct permanent roofed structure touching the cyan core. Follow its full outline beyond the core. Do not invent geometry outside coverage. Work systematically across the tile, then scan courtyards, trees, fences and the empty spaces between your outlines. Include detached outbuildings. Exclude vehicles, open yards, tarps, pools, walls and exposed foundations. Compare several nearby roofs to infer cast-shadow direction for this date. Follow the eave rather than the shadow. Check pale gray surfaces, rusty metal and dark roofs against neighborhood texture and orientation.
>
> Follow the outside perimeter first. Inspect about one metre on either side for dull extensions, setbacks and recessed corners. Keep the last defensible eave when the boundary is unclear. Follow dark stripes to both ends. A stripe ending inside a roof can be a ridge. Require evidence such as an open gap, independent eave, separate wall shadow or wall running into the yard before splitting. Color alone is insufficient. Never guess how many households live under a roof.
>
> Use the native drawing coordinates from the top left, x right and y down. Save a JSON array with a unique ID per outline, a simple exterior ring, a boolean uncertainty flag and a concise note. Keep evidence for uncertain calls. Save an empty array only after inspecting a covered tile with no roofs. Check your own outline overlay and correct crossed edges, duplicates, missed candidates and poor corners before freezing the single-date pass.

Example record for a tile's `first.json` file:

```json
[{"id":"r1","xy":[[280,260],[354,262],[350,340],[276,338]],"uncertain":true,"note":"A tree obscures the northwest eave."}]
```

## Reconcile all available dates

Keep the first drawing intact. Give the reviewer the same target, the first drawing, the available historical views and the vegetation context. For a second independent run, keep all first-run decisions hidden until that run is complete.

> Compare the entire sequence, including gaps and marginal candidates. Recheck a roof beneath deciduous trees on the clearest date. When two older freestanding roofs later touch, inspect the fixed eaves and wall shadows before deciding to keep two. A continuous extension may remain one roof. Exclude later additions from earlier dates. Investigate apparent disappearances using alternative explanations such as shadow, canopy and offsets. Check apparent gaps against the original. Keep ambiguous structures flagged. Do not force monotonic growth.

Save each tile's final array as `reviewed.json` even if unchanged. Preserve IDs where possible. Record changed IDs, relevant dates and reasons in notes, including lineage on merges and splits. Keep a separate local record of removed candidates. With no usable history, record that limitation and retain the inspected single-date pass. For multiyear comparisons, keep grouping-only count judgments separate from geometry. A count does not justify an invisible dividing line.

For a detailed review of independently drawn years, use `uv run --locked python scripts/review.py captures.json work/sheets`. It accepts a JSON array of records with `date`, relative `image` path, pixel `offset` [dx,dy] to add, and `roofs` arrays in the format above. Use [0,0] on prealigned captures. The helper produces before/after image sheets and a decision ledger. Inspect chains of linked outlines and the gaps outside all groups.

## Assemble and hand off

```sh
uv run --locked python scripts/tandem.py assemble work/block-a --name first
uv run --locked python scripts/tandem.py assemble work/block-a --name reviewed
uv run --locked python scripts/disagreement.py work/block-a/reviewed.geojson work/block-a/checks.csv
```

- Require every tile. Inspect missing pixels, edges and adjacent tiles. The assembler assigns by full-polygon centroid and flags internal overlaps above 0.01 m². This ownership rule cannot resolve two slightly different centroids across a seam. Review those manually. Keep holes and complex existing objects in the reference layer.
- When there is enough support, assembly adds **Suggested edges** to the reviewed session and writes `reviewed.edges.csv` and `reviewed.edges.geojson`. Inspect the proposed moves in **Overlay**. Each side can move at most 45 cm. Keep the draft geometry intact and let the mapper choose. The first pass never receives proposals.
- **Review differences.** Keep both passes. Reviewed assembly automatically compares against a complete first pass (GeoJSON or all first-pass tiles). If an independent same-date pass covers the same area, use its frozen GeoJSON for `--compare` instead. Never use OSM, the drone benchmark or another year as that pass. A revision is not an independent reading. With one pass, give specific reasons for uncertain outlines and point the mapper to **Flagged**.
- Hand off both alternatives unchanged. Inspect `evidence.outlineGroups` for priority 0–2 cases. Start with disputed divisions where combined roof areas overlap by at least 80%, then check conflicting shapes and roofs found on only one side. Keep the `comparison-pass` layer, including when one side is empty. Note gaps, shadows and obscured edges. Sample agreements and empty areas for shared misses. Never resolve a disagreement by agent vote. In Pergamino, three reviewers agreed with one another and disagreed with both drone readings on both disputed joins.
- Tell the mapper how many cases await **Review differences**. Choosing a trace changes the editable draft. **Unsure** leaves the case open. Only the mapper approves buildings. Leave `differenceReview` unset for new jobs. **Save work** preserves both versions. **Export → Review decisions** records the choices and source IDs.
- **Shared walls.** Inspect neighbors together across tile seams. If **Suggested walls** appears, use **Overlay** and check both sides before applying a change. Proposals preserve the outer coverage and every roof. Leave alleys and courtyards open. The script never merges or splits buildings automatically.
- Produce `work/block-a/reviewed.tandem.json` and `work/block-a/reviewed.geojson`. Record coverage gaps in `description`. For browser jobs, the server opens the draft automatically and deletes the temporary workspace. Remind the mapper to save or export their work. For separate tasks, deliver both files and explain how to use **Open draft** with the session file.
- Add a current local OSM building GeoJSON as a reference. Check duplicates, shifted blocks, shared walls, roads and existing tags. Preserve existing object identity and history in the actual OSM editor. Treat overlap as a review signal.
- Report source dates, coverage gaps, draft count, uncertain count, review notes and filenames. In the session, record only dates actually consulted in `evidence.history` and `evidence.ndviDate`. Use an empty list and null when unavailable. Return the draft to the mapper for corrections. Do not approve on the mapper's behalf, automate uploads or use a reviewed count as proof of accuracy.

## Where these checks came from

Adapted from [Nicolás Lazo’s CABA building import](https://github.com/nicolaslazo/osm-bsas-building-import/tree/9f22e1fa9c51a8dfdd71f4e7618c475e9c873bb8). See `bin/measure-offset.py` and migrations 087–102 for displacement and shared walls, and 120 and 130 for group matching ([MIT notice](NOTICE)). Tandem sets its own review priorities.
