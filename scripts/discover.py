"""Small, explicit metadata queries for a neighborhood. No image or tile downloads."""

import argparse
import json
import re
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

from language import tr
from shapely.geometry import shape
from tandem import boundary

CONFIG = (
    "https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json"
)
EARTH_SEARCH = "https://earth-search.aws.element84.com/v1/search"


def fetch(url, **params):
    if urlsplit(url).scheme != "https":
        raise ValueError("Use HTTPS for metadata requests.")
    if params:
        url += "?" + urlencode(params)
    req = Request(  # noqa: S310 - HTTPS validated above.
        url,
        headers={
            "User-Agent": "OSM-Tandem/1.0 (+https://github.com/nlebovits/osm-tandem)"
        },
    )
    with urlopen(req, timeout=18) as res:  # noqa: S310 - HTTPS validated above.
        data = res.read(8_000_001)
    if len(data) > 8_000_000:
        raise ValueError("Metadata response too large")
    doc = json.loads(data)
    if not isinstance(doc, dict) or doc.get("error"):
        raise ValueError("Metadata service returned an error")
    return doc


def stac(area, url, collection, near):
    """Check a single, bounded results page on the requested STAC API."""
    parts = urlsplit(url)
    if (
        parts.scheme != "https"
        or not parts.hostname
        or parts.query
        or parts.fragment
        or parts.username
    ):
        raise ValueError(
            "Specify an HTTPS STAC API search endpoint without credentials or query parameters."
        )
    query = {
        "bbox": ",".join(map(str, area.bounds)),
        "collections": collection,
        "limit": 50,
    }
    if near:
        start, end = near - timedelta(days=30), near + timedelta(days=30)
        query["datetime"] = f"{start}T00:00:00Z/{end}T23:59:59Z"
    result = fetch(url, **query)
    records = []
    for f in result["features"]:
        if not f.get("geometry") or not area.intersects(shape(f["geometry"])):
            continue
        p = f["properties"]
        records.append(
            {
                "id": f["id"],
                "capture": p.get("datetime") or p.get("start_datetime"),
                "cloud_percent": p.get("eo:cloud_cover"),
                "gsd": p.get("gsd"),
                "collection": f.get("collection", collection),
                "item": next(
                    (
                        x.get("href")
                        for x in f.get("links", [])
                        if x.get("rel") == "self"
                    ),
                    None,
                ),
            }
        )
    return {
        "api": url,
        "scenes": records,
        "more": any(l.get("rel") == "next" for l in result.get("links", [])),
    }


def capture(meta):
    if meta.get("SRC_DATE2"):
        return (
            datetime.fromtimestamp(int(meta["SRC_DATE2"]) / 1000, UTC)
            .date()
            .isoformat()
        )
    return datetime.strptime(str(meta["SRC_DATE"]), "%Y%m%d").date().isoformat()


def wayback(area, ids):
    """Sample releases. One mosaic can include several underlying captures."""
    index = fetch(CONFIG)
    releases = {}
    for key, entry in index.items():
        match = re.search(r"\d{4}-\d{2}-\d{2}", entry.get("itemTitle", ""))
        if match and entry.get("metadataLayerUrl"):
            releases[key] = match.group()
    if not ids:
        years = set()
        ids = []
        for key in sorted(releases, key=releases.get, reverse=True):
            year = releases[key][:4]
            if year in years:
                continue
            years.add(year)
            ids.append(key)
            if len(ids) >= 10:
                break
    records = {}
    failures = []
    for key in dict.fromkeys(ids):
        try:
            layer = index[key]["metadataLayerUrl"].rstrip("/")
            if not re.fullmatch(
                r"https://metadata\.maptiles\.arcgis\.com/arcgis/rest/services/[\w/-]+/MapServer",
                layer,
            ):
                raise ValueError("Unknown metadata endpoint")
            result = fetch(
                layer + "/4/query",
                where="1=1",
                geometry=",".join(map(str, area.bounds)),
                geometryType="esriGeometryEnvelope",
                inSR=4326,
                spatialRel="esriSpatialRelIntersects",
                outFields="*",
                returnGeometry="false",
                f="json",
            )
            if result.get("exceededTransferLimit"):
                failures.append([key, "partial results"])
            for feature in result["features"]:
                m = feature["attributes"]
                day = capture(m)
                source = m.get("NICE_DESC") or m.get("SRC_DESC")
                rec = records.setdefault(
                    (day, source),
                    {
                        "capture": day,
                        "source": source,
                        "resolution_m": m.get("SRC_RES"),
                        "releases": [],
                    },
                )
                rec["releases"].append({"id": key, "published": releases.get(key)})
        except (ValueError, TypeError, KeyError, OSError, OverflowError) as exc:
            failures.append([key, type(exc).__name__])
    return {"sampled": ids, "candidates": list(records.values()), "gaps": failures}


def main():
    parser = argparse.ArgumentParser(
        description=tr(
            __doc__,
            "Hacé consultas acotadas de metadatos sobre un barrio. Sin descargas de imágenes ni teselas.",
        )
    )
    parser.add_argument("area", type=Path)
    parser.add_argument(
        "--wayback",
        action="store_true",
        help=tr(
            "Check one release per year for up to ten years.",
            "Consultá una publicación por año, hasta diez años.",
        ),
    )
    parser.add_argument(
        "--release",
        action="append",
        default=[],
        help=tr(
            "Specific Wayback release ID. Repeat up to ten times.",
            "ID de una publicación de Wayback. Repetí hasta diez veces.",
        ),
    )
    parser.add_argument(
        "--stac",
        metavar="SEARCH_URL",
        help=tr(
            "HTTPS STAC /search endpoint.", "URL HTTPS de búsqueda STAC (/search)."
        ),
    )
    parser.add_argument("--collection", default="sentinel-2-l2a")
    parser.add_argument(
        "--near",
        type=date.fromisoformat,
        help=tr(
            "Search within 30 days of this date. Defaults to Earth Search Sentinel-2 L2A.",
            "Buscá en un intervalo de 30 días a cada lado de esta fecha. Por defecto, usa Sentinel-2 L2A en Earth Search.",
        ),
    )
    args = parser.parse_args()
    if not (args.wayback or args.release or args.stac or args.near):
        parser.error(
            tr(
                "Choose --wayback, --release ID, --near YYYY-MM-DD or --stac URL.",
                "Elegí --wayback, --release ID, --near YYYY-MM-DD o --stac URL.",
            )
        )
    if len(args.release) > 10:
        parser.error(
            tr(
                "Check at most ten releases per call.",
                "Consultá hasta diez publicaciones por vez.",
            )
        )
    area = boundary(args.area)
    result = {"bbox": area.bounds}
    if args.wayback or args.release:
        try:
            result["wayback"] = wayback(area, args.release)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            result["wayback"] = {"error": str(exc)}
    if args.stac or args.near:
        try:
            result["stac"] = stac(
                area, args.stac or EARTH_SEARCH, args.collection, args.near
            )
        except (OSError, ValueError, KeyError, TypeError) as exc:
            result["stac"] = {"error": str(exc)}
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
