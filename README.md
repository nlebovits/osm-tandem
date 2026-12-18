<h1><img src="ui/tandem.svg" alt="OSM Tandem" width="292"></h1>

[Español](README.es.md) · [![CI](https://github.com/nlebovits/osm-tandem/actions/workflows/ci.yml/badge.svg)](https://github.com/nlebovits/osm-tandem/actions/workflows/ci.yml)

An AI agent traces buildings for OpenStreetMap. You review the outlines in your browser and decide what to keep.

## Quick start

Paste this into Claude Code, Codex or Gemini CLI on your computer.

```text
Install the skill from https://github.com/nlebovits/osm-tandem and open Tandem.
```

Your agent installs Tandem and starts a local server. Open the link it gives you, draw or import a boundary, then click **Start mapping**. Next time, just ask your agent to `Open Tandem`.

https://github.com/user-attachments/assets/e52f6e2c-efba-4a38-bf03-94a6bddfed71

### Choose imagery

Start with Esri World Imagery or use **Imagery** to add a GeoTIFF, a cloud-optimized GeoTIFF URL or a STAC catalog. **Find open imagery** looks for drone photos on OpenAerialMap.

### Review and export

If the two passes disagree, open **Review differences**. Compare the outlines over the same image, choose a version or mark **Unsure**. You’ll also see roofs that only one pass found. Try **Tutorial → Examples → Pergamino → Mastrángelo**.

Your choices update the draft. Edit the corners and tags, then approve or reject each footprint. **Save work** keeps both alternatives in a session you can reopen. **Export** lets you download your decisions or just the approved GeoJSON. Tandem never uploads to OSM.

## What’s in the skill

[The skill](SKILL.md) guides one agent or a team through the same steps.

1. Find recent and historical imagery through [Portolan](https://registry.portolan-sdi.org/), [STAC Index](https://stacindex.org/catalogs) and Esri Wayback. Align the images using landmarks that haven’t moved.
2. Trace roofs without seeing existing footprints. Use shadows, earlier images and Sentinel-2 vegetation data (NDVI) where available to check ambiguous edges.
3. Check image shifts, gaps, duplicates and shared walls. Flag ambiguous roofs and put disputed splits and merges first in the review queue.

## How we developed it

We tested Tandem mainly in and around informal settlements in Argentina. We refined the instructions after each comparison.

https://github.com/user-attachments/assets/ea31ff27-8ad4-4526-b0de-ee71e07ad683

- **[Papa Francisco](examples/papa-francisco/)**. We estimated 438 roofs for 2023. An official field survey counted 529 buildings. A shared roof can hide separate entrances. Comparing [five years of imagery](https://papa-francisco.lebovitsnissim.chatgpt.site) helped agents distinguish adjoining roofs and raised our 2026 estimate from 444 to 497.
- **[Rosario](examples/rosario/)**. Agents mapped [12 areas in seven neighborhoods](https://rosario-footprints.lebovitsnissim.chatgpt.site) without seeing OSM. They drew 500 outlines where OSM had 389. When I checked both maps against the imagery, the agents’ outlines looked as good as the hand-drawn ones and often better.
- **[Pergamino](examples/pergamino/)**. Across 15 blocks in eight neighborhoods, satellite traces came close to the drone traces. The sharper drone photos showed more detail along roof edges.

Based on these comparisons, we think Tandem can produce OSM-grade building footprints or better with Esri World Imagery and human review.

Try **Tutorial → Examples → Rosario** and drag the **Swipe** divider to compare the maps yourself.

## Development

<details>
<summary>Local setup, tests and CI</summary>

[uv](https://docs.astral.sh/uv/getting-started/installation/) manages Python and dependencies. Browser tests require Node.js 22 or later.

```sh
uv sync --locked --all-extras
uv run --locked python scripts/serve.py
```

[CI](.github/workflows/ci.yml) runs Ruff, checks JavaScript syntax, runs offline tests and scans dependencies and workflows.

```sh
uv run --locked ruff format .
uv run --locked ruff check .
uv run --locked --all-extras python -m unittest discover -s tests -v
uv audit --locked
uvx zizmor==1.33.1 --offline .github/workflows
```

Set `TANDEM_LANGUAGE=es` for Spanish terminal messages. The browser has its own language setting.

</details>

## Sources and contributions

Tandem’s code, documentation and skill are licensed under [Apache 2.0](LICENSE). The [Inter font](ui/fonts/OFL.txt), imagery and example data retain their own licenses. We adapted review checks from [Nicolás Lazo’s CABA building import](https://github.com/nicolaslazo/osm-bsas-building-import) ([MIT notice](NOTICE)).

The examples use IGN Argentina aerial photography, [OpenAerialMap](https://openaerialmap.org/) imagery ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) or [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), Esri World Imagery and Wayback, ReNaBaP boundaries and modified Copernicus Sentinel data. The Rosario snapshot is © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under the ODbL.

Before contributing to OSM, check source permissions, compare your draft with existing buildings and consult the local community. Read the [import guidelines](https://wiki.openstreetmap.org/wiki/Import/Guidelines) and [automated edits code of conduct](https://wiki.openstreetmap.org/wiki/Automated_Edits_code_of_conduct).
