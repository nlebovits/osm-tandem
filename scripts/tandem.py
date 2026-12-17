"""Prepare image sheets and reconstruct complete roof polygons from agent drawings."""

from __future__ import annotations

import argparse
import base64
import csv
import json
import math
from datetime import date
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image, ImageDraw
from pyproj import CRS, Transformer
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from shapely import Polygon, STRtree, box, transform, union_all
from shapely.geometry import mapping, shape


def read(path):
    return path.read_text(encoding="utf-8-sig")


def save(path, data):
    with path.open("x", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        f.write("\n")


def boundary(path):
    d = json.loads(read(path))
    features = d["features"] if d.get("type") == "FeatureCollection" else [d]
    polys = [shape(f.get("geometry", f)) for f in features]
    if not polys or any(
        p.geom_type not in {"Polygon", "MultiPolygon"} or not p.is_valid or p.is_empty
        for p in polys
    ):
        raise ValueError("Provide valid WGS84 Polygon or MultiPolygon boundaries.")
    area = union_all(polys)
    w, s, e, n = area.bounds
    if not (-180 <= w < e <= 180 and -80 <= s < n <= 84) or max(e - w, n - s) > 2:
        raise ValueError("Use a local neighborhood in WGS84 longitude, latitude.")
    return area


def project(a, b):
    return Transformer.from_crs(a, b, always_xy=True).transform


def sheet(src, crs, left, top, size, pixels, ndvi=False):
    """Warp only one crop. Raster corners use pixel edges and north is up."""
    resolution = size / pixels
    with WarpedVRT(
        src,
        crs=crs,
        transform=from_origin(left, top, resolution, resolution),
        width=pixels,
        height=pixels,
        add_alpha=not any(i.name == "alpha" for i in src.colorinterp),
        resampling=Resampling.nearest if ndvi else Resampling.bilinear,
    ) as vrt:
        if ndvi:
            nd = vrt.read(1, out_dtype="float32")
            im = np.full((pixels, pixels, 3), [127, 119, 98], dtype="uint8")
            im[nd > 0.30] = [163, 187, 94]
            im[nd >= 0.48] = [33, 139, 82]
            im[~np.isfinite(nd) | (np.abs(nd) > 1) | (vrt.dataset_mask() == 0)] = [
                30,
                30,
                30,
            ]
            return Image.fromarray(im)
        if src.count < 3 or src.dtypes[0] != "uint8":
            raise ValueError("Supply an 8-bit RGB GeoTIFF with bands R,G,B.")
        rgb = vrt.read([1, 2, 3]).transpose((1, 2, 0))
        missing = vrt.dataset_mask() == 0
        rgb[missing] = [0, 0, 0]
        return Image.fromarray(rgb), missing


def grid(image, margin):
    grid = image.copy()
    d = ImageDraw.Draw(grid, "RGBA")
    size = grid.width
    for v in range(0, size, 50):
        color = (255, 255, 255, 110 if v % 100 == 0 else 50)
        d.line((v, 0, v, size), fill=color)
        d.line((0, v, size, v), fill=color)
        if v % 100 == 0:
            for x, y in [(v, 6), (5, v), (v, size - 18), (size - 29, v)]:
                d.text(
                    (x, y), str(v), fill="white", stroke_width=1, stroke_fill="black"
                )
    d.rectangle(
        (margin, margin, size - margin, size - margin), outline="#13eeb4", width=2
    )
    return grid


def prepare(args):
    area = boundary(args.area)
    lon, lat = area.centroid.coords[0]
    crs = CRS.from_epsg(
        (32600 if lat >= 0 else 32700) + min(60, int((lon + 180) // 6) + 1)
    )
    region = transform(area, project(4326, crs), interleaved=False)
    home = project(crs, 4326)
    side, pad, px = args.cell, args.pad, args.pixels
    if not (side > 0 and pad >= 0 and 256 <= px <= 4096):
        raise ValueError("Check cell, padding and pixel dimensions.")
    size = side + 2 * pad
    margin = round(pad * px / size)
    dates = {args.date: args.rgb}
    for v in args.history:
        day, sep, path = v.partition("=")
        day = date.fromisoformat(day).isoformat()
        if not sep or day in dates:
            raise ValueError(
                "Use a distinct --history YYYY-MM-DD=image.tif per capture."
            )
        dates[day] = Path(path)
    if len(dates) > 1 and args.registration != "off":
        from edges import History
    offsets = {}
    for value in args.offset:
        day, _, pair = value.partition("=")
        if day == args.date or day not in dates or day in offsets:
            raise ValueError("Set one offset for each adjusted supporting date only.")
        east, north = map(float, pair.split(","))
        if not math.isfinite(east + north):
            raise ValueError("Offsets must be finite metres.")
        offsets[day] = (east, north)
    for path in [*dates.values(), *([args.ndvi] if args.ndvi else [])]:
        if not path.is_file():
            raise ValueError(f"Local raster missing: {path}")
        with rasterio.open(path) as src:
            if not src.crs:
                raise ValueError(f"Missing CRS: {path}")
    if bool(args.ndvi) != bool(args.ndvi_date):
        raise ValueError("Provide both --ndvi and --ndvi-date.")
    left, bottom, right, top = region.bounds

    # GeoJSON round trips can turn 60 m into 60.0007 m. Ignore sub-pixel
    # slivers so a single task does not turn into four tracing jobs.
    def cell_count(span):
        return max(1, math.ceil((span - min(0.002, size / px / 4)) / side))

    cols, rows = cell_count(right - left), cell_count(top - bottom)
    if rows * cols > args.max_tiles:
        raise ValueError(
            f"Grid spans {rows * cols} cells. Check bounds or raise --max-tiles."
        )
    out = args.job
    out.mkdir(parents=True, exist_ok=False)
    tiles = []
    for row in range(rows):
        for col in range(cols):
            x, y = left + col * side, top - row * side
            core = box(x, y - side, x + side, y)
            if region.intersection(core).area == 0:
                continue
            key = f"r{row:03}c{col:03}"
            folder = out / key
            folder.mkdir()
            tile = {"id": key, "left": x - pad, "top": y + pad, "row": row, "col": col}
            history = None
            for day, path in dates.items():
                with rasterio.open(path) as src:
                    # To move the image east and north, sample west and south.
                    dx, dy = offsets.get(day, (0, 0))
                    im, mask = sheet(src, crs, x - pad - dx, y + pad - dy, size, px)
                if day == args.date:
                    im.save(folder / "plain.png")
                    grid(im, margin).save(folder / "grid.png")
                    if len(dates) > 1 and args.registration != "off":
                        history = History(
                            folder, tile, crs, size, im, mask, args.registration
                        )
                    tile["missing_fraction"] = round(
                        float(mask[margin : px - margin, margin : px - margin].mean()),
                        5,
                    )
                else:
                    hist = folder / "history"
                    hist.mkdir(exist_ok=True)
                    im.save(hist / f"{day}.png")
                    if history is not None:
                        history.add(day, im, mask, day in offsets)
            if history is not None:
                report = history.finish()
                save(folder / "registration.json", report)
                tile["registration"] = {
                    "aligned": report["aligned"],
                    "persistent_pixels": report["persistent_pixels"],
                }
                del history
            if args.ndvi:
                with rasterio.open(args.ndvi) as src:
                    sheet(src, crs, x - pad, y + pad, size, px, True).save(
                        folder / "ndvi.png"
                    )
            tiles.append(tile)
    if not tiles or all(t["missing_fraction"] == 1 for t in tiles):
        raise ValueError(
            "No visible target pixels inside the work grid. Check the image extent."
        )
    preview = max(right - left, top - bottom) + 2 * pad
    with rasterio.open(args.rgb) as src:
        im, _ = sheet(
            src,
            crs,
            left - pad,
            top + pad,
            preview,
            min(4096, max(px, math.ceil(preview * px / size))),
        )
        im.save(out / "preview.jpg", quality=92)
    corners = [
        home(left - pad + i * preview, top + pad - j * preview)
        for i, j in [(0, 0), (1, 0), (0, 1)]
    ]
    save(
        out / "job.json",
        {
            "source": args.source,
            "date": args.date,
            "ndviDate": args.ndvi_date,
            "offsetsEastNorth": offsets,
            "captures": {k: v.name for k, v in dates.items()},
            "registration": args.registration if len(dates) > 1 else "off",
            "crs": crs.to_string(),
            "boundary": mapping(area),
            "left": left,
            "top": top,
            "cell": side,
            "pad": pad,
            "pixels": px,
            "margin": margin,
            "metresPerPixel": size / px,
            "corners": corners,
            "tiles": tiles,
        },
    )
    print(
        f"{len(tiles)} tiles, {sum(t['missing_fraction'] > 0 for t in tiles)} with gaps. See {out / 'job.json'}."
    )


def assemble(args):
    job = args.job
    meta = json.loads(read(job / "job.json"))
    crs = meta["crs"]
    back = project(crs, 4326)
    region = transform(shape(meta["boundary"]), project(4326, crs), interleaved=False)
    px, scale = meta["pixels"], meta["metresPerPixel"]
    features, geoms = [], []
    missing = []
    for t in meta["tiles"]:
        path = job / t["id"] / (args.name + ".json")
        if not path.is_file():
            missing.append(t["id"])
            continue
        rows = json.loads(read(path))
        if not isinstance(rows, list):
            raise TypeError(f"{path} must be a JSON array")
        ids = set()
        for row in rows:
            if not isinstance(row.get("id"), (str, int)) or not str(row["id"]).strip():
                raise ValueError(f"Missing roof ID in {path}")
            key = t["id"] + "-" + str(row["id"])
            if key in ids:
                raise ValueError(f"Duplicate ID {key}")
            ids.add(key)
            xy = row["xy"]
            if len(xy) < 3 or not all(0 <= x <= px and 0 <= y <= px for x, y in xy):
                raise ValueError(f"Out of frame {key}")
            g = Polygon([(t["left"] + x * scale, t["top"] - y * scale) for x, y in xy])
            if len(set(map(tuple, xy))) < len(xy) - int(xy[0] == xy[-1]):
                raise ValueError(f"Repeated vertex in {key}")
            if not g.is_valid or g.is_empty or not g.area:
                raise ValueError(f"Invalid outline {key}")
            x, y = g.centroid.coords[0]
            col = math.floor((x - meta["left"]) / meta["cell"] + 1e-10)
            r = math.floor((meta["top"] - y) / meta["cell"] + 1e-10)
            if (r, col) != (t["row"], t["col"]) or not region.covers(g.centroid):
                continue
            flags = []
            if any(min(u, v, px - u, px - v) <= 1 for u, v in xy):
                flags.append("Touches image edge")
            if t["missing_fraction"]:
                flags.append("Partial tile coverage")
            if not isinstance(row.get("uncertain"), bool):
                raise TypeError(f"Set uncertain true or false on {key}")
            if row["uncertain"] and not row.get("note"):
                raise ValueError(f"Explain uncertainty on {key}")
            props = {
                "status": "pending",
                "uncertain": row["uncertain"],
                "note": row.get("note", ""),
                "flags": flags,
                "tags": {"building": "yes"},
                "source": meta["source"],
                "date": meta["date"],
                "tile": t["id"],
            }
            features.append(
                {
                    "type": "Feature",
                    "id": key,
                    "geometry": mapping(transform(g, back, interleaved=False)),
                    "properties": props,
                }
            )
            geoms.append(g)
    if missing:
        raise ValueError("Missing tile results: " + ", ".join(missing))
    tree = STRtree(geoms)
    for i, g in enumerate(geoms):
        for j in tree.query(g):
            if j <= i or g.intersection(geoms[j]).area <= 0.01:
                continue
            for a, b in [(i, j), (j, i)]:
                features[a]["properties"]["flags"].append(
                    "Overlaps " + features[b]["id"]
                )
    for f in features:
        if f["properties"]["flags"]:
            f["properties"]["uncertain"] = True
    fc = {"type": "FeatureCollection", "features": features}
    review = job / (args.name + ".tandem.json")
    geo = job / (args.name + ".geojson")
    if review.exists() or geo.exists():
        raise FileExistsError("Use a new pass name to preserve existing files.")
    photo = (
        "data:image/jpeg;base64,"
        + base64.b64encode((job / "preview.jpg").read_bytes()).decode()
    )
    gaps = [t["id"] for t in meta["tiles"] if t["missing_fraction"]]
    references = []
    registration = {}
    description = f"Coverage gaps affect {len(gaps)} of {len(meta['tiles'])} tiles. Check seams and empty areas."
    for tile in meta["tiles"]:
        if "registration" in tile:
            report = json.loads(read(job / tile["id"] / "registration.json"))
            registration[tile["id"]] = report
    if registration:
        count = sum(len(r["aligned"]) for r in registration.values())
        total = sum(len(r["captures"]) for r in registration.values())
        description += f" {count} of {total} supporting views passed alignment and duplicate checks."
    if args.name != "first" and any(
        r["persistent_pixels"] for r in registration.values()
    ):
        from edges import suggestions

        proposed = suggestions(job, meta, features, geoms, region, back)
        if proposed:
            layer, rows = proposed
            references.append(layer)
            description += " Review suggested edges in Overlay."
            csv_path = job / (args.name + ".edges.csv")
            geo_path = job / (args.name + ".edges.geojson")
            if csv_path.exists() or geo_path.exists():
                raise FileExistsError("Edge review output already exists.")
            with csv_path.open("x", encoding="utf-8", newline="") as stream:
                writer = csv.writer(stream)
                writer.writerow(
                    [
                        "id",
                        "side_index",
                        "normal_offset_m",
                        "support_before",
                        "support_after",
                    ]
                )
                writer.writerows(rows)
            save(geo_path, layer)
    save(
        review,
        {
            "name": job.name,
            "source": meta["source"],
            "date": meta["date"],
            "boundary": meta["boundary"],
            "description": description,
            "partialTiles": gaps,
            "evidence": {
                "history": [day for day in meta["captures"] if day != meta["date"]],
                "ndviDate": meta.get("ndviDate"),
                "offsetsEastNorth": meta.get("offsetsEastNorth", {}),
                "registration": registration,
            },
            "photo": {"data": photo, "corners": meta["corners"]},
            "draft": fc,
            "references": references,
        },
    )
    save(geo, fc)
    print(f"{len(features)} outlines. Open {review} in the review UI.")


def ndvi(args):
    with (
        rasterio.open(args.red) as r,
        rasterio.open(args.nir) as n,
        rasterio.open(args.scl) as s,
    ):
        if not (r.crs and n.crs and s.crs):
            raise ValueError("Missing band CRS.")
        if r.crs != n.crs or r.shape != n.shape or r.transform != n.transform:
            raise ValueError("Red and NIR must share a grid.")
        profile = {
            "driver": "GTiff",
            "height": r.height,
            "width": r.width,
            "crs": r.crs,
            "transform": r.transform,
            "dtype": "float32",
            "count": 1,
            "compress": "deflate",
            "nodata": -9999,
        }
        if args.out.exists():
            raise FileExistsError(args.out)
        with (
            WarpedVRT(
                s,
                crs=r.crs,
                transform=r.transform,
                width=r.width,
                height=r.height,
                resampling=Resampling.nearest,
            ) as cls,
            rasterio.open(args.out, "w", **profile) as dst,
        ):
            for _, win in r.block_windows(1):

                def reflectance(src, window=win):
                    return (
                        src.read(1, window=window, masked=True)
                        .astype("float32")
                        .filled(np.nan)
                        * args.scale
                        + args.offset
                    )

                a, b = reflectance(r), reflectance(n)
                good = (
                    np.isin(cls.read(1, window=win), [4, 5, 6])
                    & np.isfinite(a + b)
                    & (a + b > 0)
                )
                v = np.divide(b - a, b + a, where=good, out=np.full_like(a, -9999))
                dst.write(v, 1, window=win)


def sample(args):
    """Locate a view or the sample from its three georeferenced corners."""
    request = json.loads(read(Path("request.json")))
    meta = request.get("sample") or request.get("imagery", {})
    if meta.get("file") not in ("sample.webp", "view.png"):
        raise ValueError("No map crop attached. Use an available RGB GeoTIFF.")
    if args.out.exists():
        raise FileExistsError(args.out)
    with Image.open(meta["file"]) as image:
        rgb = np.asarray(image.convert("RGB"))
    height, width = rgb.shape[:2]
    mercator = project(4326, 3857)
    p, q, r = [mercator(*point) for point in meta["corners"]]
    affine = rasterio.Affine(
        (q[0] - p[0]) / width,
        (r[0] - p[0]) / height,
        p[0],
        (q[1] - p[1]) / width,
        (r[1] - p[1]) / height,
        p[1],
    )
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(
        args.out,
        "w",
        driver="GTiff",
        width=width,
        height=height,
        count=3,
        dtype="uint8",
        crs="EPSG:3857",
        transform=affine,
    ) as dst:
        dst.write(rgb.transpose(2, 0, 1))
        dst.update_tags(
            source=meta["credit"],
            license=meta.get("license", "unspecified"),
            capture=meta.get("date") or "unknown",
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(required=True)
    p = sub.add_parser(
        "sample", help="Convert the attached map view or sample to GeoTIFF."
    )
    p.set_defaults(func=sample)
    p.add_argument("out", type=Path)
    p = sub.add_parser(
        "prepare", help="Make overlapping, georeferenced tracing sheets."
    )
    p.set_defaults(func=prepare)
    for arg in ("area", "rgb", "job"):
        p.add_argument(arg, type=Path)

    def day(x):
        return date.fromisoformat(x).isoformat()

    p.add_argument(
        "--date", required=True, type=lambda s: "unknown" if s == "unknown" else day(s)
    )
    p.add_argument(
        "--offset",
        action="append",
        default=[],
        metavar="YYYY-MM-DD=EAST,NORTH",
        help="Measured correction to supporting imagery, in grid metres.",
    )
    p.add_argument("--source", required=True)
    p.add_argument(
        "--registration",
        choices=("auto", "patches", "translation", "off"),
        default="auto",
        help="Match supporting dates automatically. Use patches to skip optional AROSICS, translation for one shift per tile, or off to keep only supplied offsets.",
    )
    p.add_argument("--history", action="append", default=[], metavar="YYYY-MM-DD=TIFF")
    p.add_argument("--ndvi", type=Path)
    p.add_argument("--ndvi-date", type=day)
    p.add_argument("--cell", type=int, default=60)
    p.add_argument("--pad", type=int, default=20)
    p.add_argument("--pixels", type=int, default=1000)
    p.add_argument("--max-tiles", type=int, default=1000)
    p = sub.add_parser("assemble", help="Collect drawings using centroid ownership.")
    p.set_defaults(func=assemble)
    p.add_argument("job", type=Path)
    p.add_argument(
        "--name", default="reviewed", choices=["first", "reviewed", "second"]
    )
    p = sub.add_parser("ndvi", help="Compute masked NDVI using Sentinel-2 L2A bands.")
    p.set_defaults(func=ndvi)
    for arg in ("red", "nir", "scl", "out"):
        p.add_argument(arg, type=Path)
    p.add_argument("--scale", type=float, required=True)
    p.add_argument("--offset", type=float, required=True)
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
