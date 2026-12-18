<h1><img src="ui/tandem.svg" alt="OSM Tandem" width="292"></h1>

[Español](README.es.md) · [![CI](https://github.com/nlebovits/osm-tandem/actions/workflows/ci.yml/badge.svg)](https://github.com/nlebovits/osm-tandem/actions/workflows/ci.yml)

Choose a neighborhood and ask an AI agent to trace its buildings. Open the draft in your browser, correct the outlines and tags, then decide what to keep for OpenStreetMap.

## Quick start

Paste this into Claude Code, Codex or Gemini CLI on your computer.

```text
Install and start https://github.com/nlebovits/osm-tandem locally.
Follow “Open Tandem locally” in SKILL.md and give me the link.
```

Your agent uses [uv](https://docs.astral.sh/uv/) to install the locked dependencies and start a local server. Open the link and search for a neighborhood. Draw a boundary or import a GeoJSON polygon. Choose **Run**, then **Start mapping**. Follow the activity log and watch outlines appear as the agent saves each tile. The final draft opens in the same tab with every outline pending review.

**Agent output** shows messages, commands, results and errors as the local CLI reports them. Expand the transcript to debug a run or copy it before switching projects. Tandem keeps the latest 600 entries in this tab and shortens long output. Check for sensitive details before sharing.

## Choose imagery

The **Imagery** menu in the project panel starts with Esri World Imagery. Use it to open a local GeoTIFF or paste a URL for a cloud-optimized GeoTIFF or STAC catalog. Choose **Find open imagery** to check OpenAerialMap for your area. With Esri selected, Tandem checks that the visible crop covers the boundary before it starts the agent. A missing capture date, historical image or NDVI layer won’t block tracing.

<!-- Add a screenshot of the imagery picker once the interface settles. -->

## Compare and edit

In **Tutorial → Examples → Rosario**, drag the **Swipe** divider to compare the draft with OpenStreetMap. Select **First pass** to see what historical review changed.

If you see **Suggested edges** in the review filter, select a roof to compare the proposed change. You can apply it or restore the original before approving.

Every footprint starts pending. Select a roof, adjust its corners and tags as needed, then approve or reject it.

**Save work** downloads a session you can reopen. **Export → Approved GeoJSON** saves only approved outlines and their tags. Tandem never uploads to OSM.

## What’s in the skill

[SKILL.md](SKILL.md) gives the lead agent four steps. It can assign tiles to other agents or work through them in sequence.

1. **Find and align imagery.** Check [Portolan](https://registry.portolan-sdi.org/), [STAC Index](https://stacindex.org/catalogs) and Esri Wayback. Match stable landmarks across dates and check the remaining offsets.
2. **Trace roofs.** Divide the area into tiles. Follow the eaves, check shadow direction and look for missed buildings in courtyards. Keep existing footprints out of the first pass.
3. **Review ambiguous roofs.** Compare all available dates. An older image may show a gap between buildings that now touch. Tandem highlights edges visible in at least three captures and suggests small corrections for you to review. Sentinel-2 vegetation data (NDVI) can help identify gardens, but one pixel can cover both a garden and a roof.
4. **Assemble the draft.** Check tile edges for gaps, duplicates and overlaps. Flag uncertain outlines and missing imagery for human review.

## How we developed it

We refined the instructions through visual comparisons in Argentina. Open **Tutorial → Examples** to explore 27 maps from Rosario, Los Hornos, Papa Francisco and Pergamino.

- In **[Los Hornos](examples/los-hornos/)**, we traced 49 sections of Ex Club Planeadores and used shadows and vegetation to check uncertain outlines.
- In **[Papa Francisco](examples/papa-francisco/)**, the 2026 pass produced 444 outlines. Reviewing [five dates](https://papa-francisco.lebovitsnissim.chatgpt.site) suggested 497 roofs. That estimate includes 17 roofs without a January trace. The map keeps the original outlines and offers two later comparisons with 470 candidate structures and 659 roof planes.
- In **[Rosario](examples/rosario/)**, we hid OSM during tracing. The [comparison across 12 areas](https://rosario-footprints.lebovitsnissim.chatgpt.site) covered 500 agent outlines and 389 OSM features. Looking at the imagery, I often preferred the agent’s outline.
- In **[Pergamino](examples/pergamino/)**, comparing satellite and drone imagery across nine blocks revealed systematic shifts. We added alignment checks and repeated the exercise on [12 more blocks across Argentina](examples/argentina/).

## Development

From a checkout, use [uv](https://docs.astral.sh/uv/getting-started/installation/) to set up Python and the locked dependencies, including the optional GeoParquet reader.

```sh
uv sync --locked --all-extras
uv run --locked python scripts/serve.py
```

The browser task test also uses Node.js 22 or later. Set `TANDEM_LANGUAGE=es` for Spanish terminal messages. You can switch languages separately in the browser.

[CI](.github/workflows/ci.yml) runs on pull requests and pushes to `main`. Ruff checks formatting, lint and common security issues. CI also checks JavaScript syntax, runs offline tests, audits dependencies with `uv audit` and scans workflows with zizmor.

```sh
uv run --locked ruff format .
uv run --locked ruff check .
uv run --locked --all-extras python -m unittest discover -s tests -v
uv audit --locked
uvx zizmor==1.33.1 --offline .github/workflows
```

## Sources and contributions

Tandem’s code, documentation and skill are licensed under [Apache 2.0](LICENSE). The [Inter font](ui/fonts/OFL.txt), imagery and example data retain their own licenses.

The examples use IGN Argentina aerial photography, [OpenAerialMap](https://openaerialmap.org/) imagery ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) or [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), Esri World Imagery and Wayback, ReNaBaP boundaries and modified Copernicus Sentinel data. The Rosario snapshot is © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under the ODbL.

Before contributing to OSM, check source permissions, compare your draft with existing buildings and consult the local community. Read the [import guidelines](https://wiki.openstreetmap.org/wiki/Import/Guidelines) and [automated edits code of conduct](https://wiki.openstreetmap.org/wiki/Automated_Edits_code_of_conduct).
