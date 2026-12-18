"""Plan manual checks from one or two sets of roof outlines. No imagery or network access."""

import argparse
import csv
import json
import math
from pathlib import Path

from language import tr
from shapely import LineString, Polygon, STRtree, box, union_all
from shapely.geometry import shape
from subdivisions import compare_groups


def roofs(source):
    """Read intact WGS84 features. A multipart building is a single vote."""
    if source.get("type") != "FeatureCollection":
        raise ValueError(
            tr(
                "Provide a roof GeoJSON FeatureCollection",
                "Indicá una FeatureCollection de techos en GeoJSON",
            )
        )
    seen = set()
    for i, feature in enumerate(source["features"]):
        props = feature.get("properties") or {}
        key = str(
            feature.get(
                "id", props.get("@id", props.get("id", props.get("trace_id", i + 1)))
            )
        ).strip()
        p = shape(feature["geometry"])
        if (
            not key
            or key in seen
            or p.geom_type not in ("Polygon", "MultiPolygon")
            or p.is_empty
            or not p.is_valid
        ):
            raise ValueError(
                tr(
                    f"Invalid polygon or repeated ID {key!r}",
                    f"Polígono inválido o ID repetido {key!r}",
                )
            )
        w, s, e, n = p.bounds
        if not (-180 <= w <= e <= 180 and -90 <= s <= n <= 90):
            raise ValueError(
                tr(
                    "Expected longitude, latitude in WGS84",
                    "Se esperaban longitud y latitud en WGS84",
                )
            )
        seen.add(key)
        yield key, p


def group_report(a, b):
    """Return a review queue with source IDs instead of positional indices."""
    groups = compare_groups([p for _, p in a], [p for _, p in b])
    for row in groups:
        row["a"] = [a[i][0] for i in row["a"]]
        row["b"] = [b[i][0] for i in row["b"]]
    return groups


def from_geojson(sources, cell):
    """Project a neighborhood to local metres. Accept only roof-only GeoJSON."""
    from pyproj import CRS, Transformer
    from shapely import total_bounds, transform

    raw = {
        key: list(roofs(source))
        for key, source in zip(["a", "b"], sources, strict=False)
    }
    all_polys = [p for records in raw.values() for _, p in records]
    if not all_polys or not math.isfinite(cell) or cell <= 0:
        raise ValueError(
            tr(
                "Need at least one roof and a positive cell size",
                "Hace falta al menos un techo y un tamaño de celda positivo",
            )
        )
    west, south, east, north = total_bounds(all_polys)
    local = CRS.from_proj4(
        f"+proj=aeqd +lat_0={(south + north) / 2} +lon_0={(west + east) / 2} +datum=WGS84 +units=m"
    )
    project = Transformer.from_crs(4326, local, always_xy=True).transform
    unproject = Transformer.from_crs(local, 4326, always_xy=True).transform
    data = {"cell": cell}
    bounds = []
    projected = {}
    for k, records in raw.items():
        data[k] = []
        projected[k] = []
        for uid, geom in records:
            whole = transform(geom, project, interleaved=False)
            projected[k].append((uid, whole))
            parts = list(whole.geoms) if whole.geom_type == "MultiPolygon" else [whole]
            for j, p in enumerate(parts):
                bounds.append(p.bounds)
                data[k].append(
                    {
                        "id": uid if len(parts) == 1 else f"{uid}/{j + 1}",
                        "xy": list(p.exterior.coords),
                        "holes": [list(h.coords) for h in p.interiors],
                    }
                )
    if "b" in projected:
        data["groups"] = group_report(projected["a"], projected["b"])
    data["bounds"] = [
        (math.floor(min(v) / cell) if i < 2 else math.ceil(max(v) / cell)) * cell
        for i, v in enumerate(zip(*bounds, strict=True))
    ]
    return data, unproject


def layer(records):
    ids, shapes = [], []
    seen = set()
    for row in records:
        key = str(row["id"]).strip()
        poly = Polygon(row["xy"], row.get("holes", []))
        if not key or key in seen or not poly.is_valid or not poly.area > 0:
            raise ValueError(
                tr(
                    f"Invalid polygon or repeated ID {key!r}",
                    f"Polígono inválido o ID repetido {key!r}",
                )
            )
        seen.add(key)
        ids.append(key)
        shapes.append(poly)
    return ids, shapes, STRtree(shapes)


def many(source, target):
    """Flag one-to-many candidates even when the two unions coincide."""
    _, shapes, _ = source
    _, other, tree = target
    hits = set()
    for i, p in enumerate(shapes):
        n = 0
        for j in tree.query(p):
            q = other[j]
            if p.intersection(q).area >= 0.30 * min(p.area, q.area):
                n += 1
                if n > 1:
                    hits.add(i)
                    break
    return hits


def clip(data, flagged, cell):
    ids, polygons, tree = data
    parts, labels, splits = [], [], []
    for i in tree.query(cell):
        p = polygons[i].intersection(cell)
        if p.area <= 0:
            continue
        parts.append(p)
        labels.append(ids[i])
        if i in flagged:
            splits.append(ids[i])
    return union_all(parts), json.dumps(sorted(labels)), sorted(splits)


def rank(data):
    x, y, xmax, ymax = map(float, data["bounds"])
    step = float(data["cell"])
    if not all(map(math.isfinite, (x, y, xmax, ymax, step))) or step <= 0:
        raise ValueError(
            tr(
                "Check bounds and positive cell size",
                "Revisá los límites y usá un tamaño de celda positivo",
            )
        )
    dims = ((xmax - x) / step, (ymax - y) / step)
    if any(round(n) < 1 or abs(n - round(n)) > 1e-7 for n in dims):
        raise ValueError(
            tr(
                "Use bounds containing whole cells in each direction",
                "Usá límites que contengan celdas completas en ambos ejes",
            )
        )
    if dims[0] * dims[1] > 500000:
        raise ValueError(
            tr(
                "Check grid units or split this large extent into blocks",
                "Revisá las unidades de la grilla o dividí el área en bloques",
            )
        )
    paired = "b" in data
    a = layer(data["a"])
    if paired:
        b = layer(data["b"])
        am, bm = many(a, b), many(b, a)
    rows = []
    nx, ny = map(round, dims)
    for j in range(ny):
        for i in range(nx):
            x0, y0 = x + step * i, y + step * j
            square = box(x0, y0, x0 + step, y0 + step)
            if not paired:
                # Intersect original boundaries so artificial cell edges never count.
                # Half-open squares assign a shared grid line to exactly one cell.
                border = []
                if i < nx - 1:
                    border.append(LineString([(x0 + step, y0), (x0 + step, y0 + step)]))
                if j < ny - 1:
                    border.append(LineString([(x0, y0 + step), (x0 + step, y0 + step)]))
                segments, labels = [], []
                for ix in a[2].query(square):
                    roof = a[1][ix]
                    edge = roof.boundary.intersection(square)
                    for line in border:
                        edge = edge.difference(line)
                    if edge.length or roof.intersection(square).area:
                        labels.append(a[0][ix])
                    if edge.length:
                        segments.append(edge)
                rows.append(
                    {
                        "x": x0,
                        "y": y0,
                        "edge_length": union_all(segments).length,
                        "a_ids": json.dumps(sorted(labels)),
                    }
                )
                continue
            p, ai, af = clip(a, am, square)
            q, bi, bf = clip(b, bm, square)
            left, right = p.difference(q).area, q.difference(p).area
            rows.append(
                {
                    "x": x0,
                    "y": y0,
                    "a_only": left,
                    "b_only": right,
                    "disputed_area": left + right,
                    "split_merge": bool(af or bf),
                    "a_ids": ai,
                    "b_ids": bi,
                    "a_to_many": json.dumps(af),
                    "b_to_many": json.dumps(bf),
                }
            )
    # Geometry alone sets priority. Ties remain in grid order.
    field = "disputed_area" if paired else "edge_length"
    return sorted(rows, key=lambda row: -row[field])


def main():
    parser = argparse.ArgumentParser(
        description=tr(
            __doc__,
            "Planificá revisiones manuales a partir de uno o dos juegos de contornos de techos. Sin imágenes ni acceso a la red.",
        )
    )
    parser.add_argument("source", type=Path)
    parser.add_argument("csv", type=Path)
    parser.add_argument(
        "--second",
        type=Path,
        help=tr(
            "Same-area GeoJSON. Also writes a ranked .groups.json next to the CSV",
            "GeoJSON de la misma zona. También genera un archivo .groups.json junto al CSV",
        ),
    )
    parser.add_argument(
        "--cell-m",
        type=float,
        default=5,
        help=tr("GeoJSON grid size in metres", "Tamaño de celda del GeoJSON en metros"),
    )
    args = parser.parse_args()
    data = json.loads(args.source.read_text(encoding="utf-8"))
    geo = data.get("type") == "FeatureCollection"
    if geo:
        sources = [data]
        if args.second:
            sources.append(json.loads(args.second.read_text(encoding="utf-8")))
        data, back = from_geojson(sources, args.cell_m)
    elif args.second:
        parser.error(
            tr(
                "Use --second only with GeoJSON. For local grids put a and b in one file.",
                "Usá --second solo con GeoJSON. Para grillas locales, poné a y b en un solo archivo.",
            )
        )
    rows = rank(data)
    if geo:
        half = data["cell"] / 2
        for row in rows:
            lon, lat = back(row["x"] + half, row["y"] + half)
            row["lon"], row["lat"] = round(lon, 7), round(lat, 7)
            row["editor"] = (
                f"https://www.openstreetmap.org/edit?editor=id#map=20/{lat:.7f}/{lon:.7f}"
            )
    report = args.csv.with_suffix(".groups.json")
    if args.second and (report.exists() or report == args.csv):
        raise FileExistsError(report)
    with args.csv.open("x", encoding="utf-8", newline="") as out:
        writer = csv.DictWriter(out, fieldnames=["rank", *rows[0]])
        writer.writeheader()
        for i, row in enumerate(rows, 1):
            writer.writerow(dict(rank=i, **row))
    if args.second:
        with report.open("x", encoding="utf-8") as stream:
            json.dump(
                data["groups"], stream, ensure_ascii=False, allow_nan=False, indent=2
            )
            stream.write("\n")


if __name__ == "__main__":
    main()
