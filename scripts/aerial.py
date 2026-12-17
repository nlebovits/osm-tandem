"""Find intersecting imagery items in a local WGS84 GeoParquet STAC catalog."""

import argparse
import json
from pathlib import Path

import pyarrow.parquet as pq
from language import tr
from pyproj import CRS
from shapely import from_wkb
from tandem import boundary


def main():
    parser = argparse.ArgumentParser(
        description=tr(
            __doc__,
            "Buscá imágenes que intersecten el área en un catálogo STAC local en GeoParquet con WGS84.",
        )
    )
    parser.add_argument("area", type=Path)
    parser.add_argument("catalog", type=Path)
    args = parser.parse_args()
    area = boundary(args.area)
    catalog = pq.ParquetFile(args.catalog)
    meta = json.loads((catalog.schema_arrow.metadata or {}).get(b"geo", b"{}"))
    name = meta.get("primary_column", "geometry")
    geo = meta.get("columns", {}).get(name, {})
    if not geo or geo.get("encoding") != "WKB":
        parser.error(
            tr(
                "Provide GeoParquet with WKB geometry.",
                "Indicá un GeoParquet con geometría WKB.",
            )
        )
    crs = geo.get("crs", "OGC:CRS84")
    if not crs or not CRS.from_user_input(crs).equals(
        CRS.from_epsg(4326), ignore_axis_order=True
    ):
        parser.error(
            tr(
                "Expected WGS84 longitude, latitude.",
                "Se esperaban longitud y latitud en WGS84.",
            )
        )
    cols = [
        name,
        "id",
        "title",
        "gsd",
        "datetime",
        "start_datetime",
        "end_datetime",
        "license",
        "properties",
        "links",
    ]
    for batch in catalog.iter_batches(
        batch_size=1024, columns=[k for k in cols if k in catalog.schema_arrow.names]
    ):
        for row in batch.to_pylist():
            g = from_wkb(row.pop(name))
            if g is None or not g.is_valid or not g.intersects(area):
                continue
            props = row.pop("properties", {}) or {}
            if isinstance(props, str):
                props = json.loads(props)
            if isinstance(props, dict):
                row.update(
                    {k: v for k, v in props.items() if k in cols and k not in row}
                )
            links = row.pop("links", []) or []
            if isinstance(links, list):
                row["url"] = next(
                    (
                        v.get("href")
                        for v in links
                        if isinstance(v, dict) and v.get("rel") == "self"
                    ),
                    None,
                )
            print(json.dumps(row, default=str, ensure_ascii=False))


if __name__ == "__main__":
    main()
