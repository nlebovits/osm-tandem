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
from language import tr
from PIL import Image, ImageDraw
from pyproj import CRS, Transformer
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from shapely import Polygon, STRtree, box, transform, union_all
from shapely.geometry import mapping, shape
from shifts import check_shifts
from walls import review_walls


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
        raise ValueError(
            tr(
                "Provide valid WGS84 Polygon or MultiPolygon boundaries.",
                "Indicá límites válidos de tipo Polygon o MultiPolygon en WGS84.",
            )
        )
    area = union_all(polys)
    w, s, e, n = area.bounds
    if not (-180 <= w < e <= 180 and -80 <= s < n <= 84) or max(e - w, n - s) > 2:
        raise ValueError(
            tr(
                "Use a local neighborhood in WGS84 longitude, latitude.",
                "Indicá un área del tamaño de un barrio con longitud y latitud en WGS84.",
            )
        )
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
            raise ValueError(
                tr(
                    "Supply an 8-bit RGB GeoTIFF with bands R,G,B.",
                    "Indicá un GeoTIFF RGB de 8 bits con bandas R,G,B.",
                )
            )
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
        raise ValueError(
            tr(
                "Check cell, padding and pixel dimensions.",
                "Revisá el tamaño de celda, el margen y las dimensiones en píxeles.",
            )
        )
    size = side + 2 * pad
    margin = round(pad * px / size)
    dates = {args.date: args.rgb}
    for v in args.history:
        day, sep, path = v.partition("=")
        day = date.fromisoformat(day).isoformat()
        if not sep or day in dates:
            raise ValueError(
                tr(
                    "Use a distinct --history YYYY-MM-DD=image.tif per capture.",
                    "Usá un --history YYYY-MM-DD=image.tif distinto por captura.",
                )
            )
        dates[day] = Path(path)
    if len(dates) > 1 and args.registration != "off":
        from edges import History
    offsets = {}
    for value in args.offset:
        day, _, pair = value.partition("=")
        if day == args.date or day not in dates or day in offsets:
            raise ValueError(
                tr(
                    "Set one offset for each adjusted supporting date only.",
                    "Indicá un solo desplazamiento por fecha de apoyo que quieras ajustar.",
                )
            )
        east, north = map(float, pair.split(","))
        if not math.isfinite(east + north):
            raise ValueError(
                tr(
                    "Offsets must be finite metres.",
                    "Indicá desplazamientos finitos en metros.",
                )
            )
        offsets[day] = (east, north)
    for path in [*dates.values(), *([args.ndvi] if args.ndvi else [])]:
        if not path.is_file():
            raise ValueError(
                tr(f"Local raster missing: {path}", f"Falta el ráster local {path}")
            )
        with rasterio.open(path) as src:
            if not src.crs:
                raise ValueError(tr(f"Missing CRS: {path}", f"Falta el CRS de {path}"))
    if bool(args.ndvi) != bool(args.ndvi_date):
        raise ValueError(
            tr(
                "Provide both --ndvi and --ndvi-date.",
                "Indicá tanto --ndvi como --ndvi-date.",
            )
        )
    left, bottom, right, top = region.bounds

    # GeoJSON round trips can turn 60 m into 60.0007 m. Ignore sub-pixel
    # slivers so a single task does not turn into four tracing jobs.
    def cell_count(span):
        return max(1, math.ceil((span - min(0.002, size / px / 4)) / side))

    cols, rows = cell_count(right - left), cell_count(top - bottom)
    if rows * cols > args.max_tiles:
        raise ValueError(
            tr(
                f"Grid spans {rows * cols} cells. Check bounds or raise --max-tiles.",
                f"La grilla abarca {rows * cols} celdas. Revisá los límites o aumentá --max-tiles.",
            )
        )
    out = args.job
    out.mkdir(parents=True, exist_ok=False)
    tiles = []
    reports = {}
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
                reports[key] = report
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
            tr(
                "No visible target pixels inside the work grid. Check the image extent.",
                "No se ven píxeles de la imagen objetivo dentro de la grilla. Revisá el área de cobertura de la imagen.",
            )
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
    warnings = check_shifts(tiles, reports)
    if warnings:
        print(
            tr(
                f"Check {len(warnings)} isolated shifts in job.json before tracing.",
                f"Revisá {len(warnings)} desplazamientos aislados en job.json antes de trazar.",
            )
        )
    save(
        out / "job.json",
        {
            "source": args.source,
            "date": args.date,
            "ndviDate": args.ndvi_date,
            "offsetsEastNorth": offsets,
            "captures": {k: v.name for k, v in dates.items()},
            "shiftWarnings": warnings,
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
    partial = sum(t["missing_fraction"] > 0 for t in tiles)
    print(
        tr(
            f"Prepared {len(tiles)} {'tile' if len(tiles) == 1 else 'tiles'}. {partial} with gaps. See {out / 'job.json'}.",
            f"Se prepararon {len(tiles)} teselas. Hay {partial} con cobertura incompleta. Consultá {out / 'job.json'}.",
        )
    )


def tile_results(path, meta, t, region, back):
    """Apply identical geometry and ownership checks to preview and final tiles."""
    features, geoms = [], []
    px, scale = meta["pixels"], meta["metresPerPixel"]
    rows = json.loads(read(path))
    if not isinstance(rows, list):
        raise TypeError(
            tr(
                f"{path} must be a JSON array",
                f"{path} debe contener un arreglo JSON",
            )
        )
    ids = set()
    for row in rows:
        if not isinstance(row.get("id"), (str, int)) or not str(row["id"]).strip():
            raise ValueError(
                tr(f"Missing roof ID in {path}", f"Falta un ID de techo en {path}")
            )
        key = t["id"] + "-" + str(row["id"])
        if key in ids:
            raise ValueError(tr(f"Duplicate ID {key}", f"ID duplicado {key}"))
        ids.add(key)
        xy = row["xy"]
        if len(xy) < 3 or not all(0 <= x <= px and 0 <= y <= px for x, y in xy):
            raise ValueError(
                tr(f"Out of frame {key}", f"Contorno fuera de la imagen {key}")
            )
        g = Polygon([(t["left"] + x * scale, t["top"] - y * scale) for x, y in xy])
        if len(set(map(tuple, xy))) < len(xy) - int(xy[0] == xy[-1]):
            raise ValueError(
                tr(f"Repeated vertex in {key}", f"Vértice repetido en {key}")
            )
        if not g.is_valid or g.is_empty or not g.area:
            raise ValueError(tr(f"Invalid outline {key}", f"Contorno inválido {key}"))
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
            raise TypeError(
                tr(
                    f"Set uncertain true or false on {key}",
                    f"Usá true o false en uncertain para {key}",
                )
            )
        if row["uncertain"] and not row.get("note"):
            raise ValueError(
                tr(
                    f"Explain uncertainty on {key}",
                    f"Explicá la incertidumbre del contorno {key}",
                )
            )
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
    return features, geoms


def wall_layer(features, geoms, back):
    """Keep the complete proposed coverage separate from the editable draft."""
    flags, changes = review_walls(geoms)
    for i, reason in flags.items():
        features[i]["properties"]["flags"].append(reason)
    if not changes:
        return None
    layer = []
    for i, f in enumerate(features):
        geom = f["geometry"]
        props = {}
        if i in changes:
            props["original"] = geom
            geom = mapping(transform(changes[i], back, interleaved=False))
        layer.append(
            {"type": "Feature", "id": f["id"], "geometry": geom, "properties": props}
        )
    return {
        "type": "FeatureCollection",
        "kind": "wall-proposals",
        "name": "Suggested walls",
        "changed": len(changes),
        "features": layer,
    }


def compare_pass(features, geoms, reference, forward):
    """Attach review reasons after the drawing pass, preserving IDs and tags."""
    from disagreement import group_report, roofs

    lookup = {f["id"]: f["properties"] for f in features}
    a = list(zip(lookup, geoms, strict=True))
    b = []
    layer = []
    for key, geom in roofs(reference):
        other = transform(geom, forward, interleaved=False)
        if other.is_empty or not other.is_valid or not other.area:
            raise ValueError(
                tr(
                    "Check reference coordinates.",
                    "Revisá las coordenadas de referencia.",
                )
            )
        b.append((key, other))
        # The reference provides geometry only. Never copy its tags to the draft.
        layer.append(
            {"type": "Feature", "id": key, "geometry": mapping(geom), "properties": {}}
        )
    groups = group_report(a, b)
    for group in groups:
        if group["priority"] == 3:
            continue
        left, right = len(group["a"]), len(group["b"])
        if not right:
            reason = tr(
                "No strong match in the other pass",
                "Sin coincidencia clara en la otra pasada",
            )
        elif group["kind"] == "1:1":
            reason = tr(
                "Check the difference in roof area",
                "Revisá la diferencia de superficie",
            )
        else:
            reason = tr(
                f"Check divisions · {left} here, {right} in the other pass",
                f"Revisá las divisiones · {left} acá, {right} en la otra pasada",
            )
        for key in group["a"]:
            props = lookup[key]
            props["flags"].append(reason)
            props["reviewPriority"] = group["priority"]
    return groups, {
        "type": "FeatureCollection",
        "kind": "comparison-pass",
        "name": "Other pass",
        "features": layer,
    }


def comparison_source(job, meta, region, back, compare):
    """Use a complete frozen pass. Partial coverage would create false omissions."""
    first = job / "first.geojson"
    if compare is not None:
        label = "First pass" if compare.resolve() == first.resolve() else "Other pass"
        return json.loads(read(compare)), label
    if first.is_file():
        return json.loads(read(first)), "First pass"
    # Some runs save the individual tiles without assembling the first pass.
    tiles = [(job / t["id"] / "first.json", t) for t in meta["tiles"]]
    if not tiles or not all(path.is_file() for path, _ in tiles):
        return None, None
    features = []
    for path, tile in tiles:
        batch, _ = tile_results(path, meta, tile, region, back)
        features.extend(batch)
    return {"type": "FeatureCollection", "features": features}, "First pass"


def assemble(args):
    job = args.job
    meta = json.loads(read(job / "job.json"))
    compare = getattr(args, "compare", None)
    if compare and args.name == "first":
        raise ValueError(
            tr("Keep the first pass blind.", "Mantené la primera pasada a ciegas.")
        )
    crs = meta["crs"]
    back = project(crs, 4326)
    region = transform(shape(meta["boundary"]), project(4326, crs), interleaved=False)
    features, geoms = [], []
    missing = []
    for t in meta["tiles"]:
        path = job / t["id"] / (args.name + ".json")
        if not path.is_file():
            missing.append(t["id"])
            continue
        batch, shapes = tile_results(path, meta, t, region, back)
        features.extend(batch)
        geoms.extend(shapes)
    if missing:
        raise ValueError(
            tr("Missing tile results: ", "Faltan resultados para estas teselas: ")
            + ", ".join(missing)
        )
    tree = STRtree(geoms)
    for i, g in enumerate(geoms):
        for j in tree.query(g):
            if j <= i or g.intersection(geoms[j]).area <= 0.01:
                continue
            for a, b in [(i, j), (j, i)]:
                features[a]["properties"]["flags"].append(
                    "Overlaps " + features[b]["id"]
                )
    fc = {"type": "FeatureCollection", "features": features}
    review = job / (args.name + ".tandem.json")
    geo = job / (args.name + ".geojson")
    if review.exists() or geo.exists():
        raise FileExistsError(
            tr(
                "Use a new pass name to preserve existing files.",
                "Usá otro nombre de pasada para conservar los archivos existentes.",
            )
        )
    photo = (
        "data:image/jpeg;base64,"
        + base64.b64encode((job / "preview.jpg").read_bytes()).decode()
    )
    gaps = [t["id"] for t in meta["tiles"] if t["missing_fraction"]]
    references = []
    registration = {}
    description = tr(
        f"Coverage gaps affect {len(gaps)} of {len(meta['tiles'])} tiles. Check seams and empty areas.",
        f"Teselas con cobertura parcial o sin imágenes: {len(gaps)} de {len(meta['tiles'])}. Revisá las uniones y las zonas vacías.",
    )
    for tile in meta["tiles"]:
        if "registration" in tile:
            report = json.loads(read(job / tile["id"] / "registration.json"))
            registration[tile["id"]] = report
    warnings = check_shifts(meta["tiles"], registration)
    meta["shiftWarnings"] = warnings
    if registration:
        count = sum(len(r["aligned"]) for r in registration.values())
        total = sum(len(r["captures"]) for r in registration.values())
        description += tr(
            f" {count} of {total} supporting views passed alignment and duplicate checks.",
            f" {count} de {total} imágenes de apoyo pasaron los controles de alineación y duplicados.",
        )
    groups = None
    if args.name != "first":
        shifts = {}
        for warning in warnings:
            shifts.setdefault(warning["tile"], []).append(
                warning["date"] + " · " + warning["reason"]
            )
        for f in features:
            props = f["properties"]
            props["flags"].extend(shifts.get(props["tile"], []))
        if warnings:
            description += tr(
                " Check isolated image shifts before using historical edges.",
                " Revisá los desplazamientos aislados antes de usar bordes históricos.",
            )
        if compare is not None or args.name == "reviewed":
            source, label = comparison_source(job, meta, region, back, compare)
        else:
            source = None
        if source is not None:
            groups, other = compare_pass(features, geoms, source, project(4326, crs))
            other["name"] = label
            # An entirely empty side can still be a valid comparison.
            if any(g["kind"] != "1:1" or g["iou"] < 1 - 1e-8 for g in groups):
                references.append(other)
            extra = sum(g["kind"] == "0:1" for g in groups)
            if extra:
                description += tr(
                    f" Check {extra} unmatched outlines in the other pass.",
                    f" Revisá {extra} contornos sin coincidencia de la otra pasada.",
                )
        walls = wall_layer(features, geoms, back)
        if walls:
            references.append(walls)
            description += tr(
                " Compare suggested walls in Overlay.",
                " Revisá las medianeras sugeridas en Superponer.",
            )
    for f in features:
        if f["properties"]["flags"]:
            f["properties"]["uncertain"] = True
    if args.name != "first" and any(
        r["persistent_pixels"] for r in registration.values()
    ):
        from edges import suggestions

        proposed = suggestions(job, meta, features, geoms, region, back)
        if proposed:
            layer, rows = proposed
            references.append(layer)
            description += tr(
                " Review suggested edges in Overlay.",
                " Elegí Superponer para revisar los bordes sugeridos.",
            )
            csv_path = job / (args.name + ".edges.csv")
            geo_path = job / (args.name + ".edges.geojson")
            if csv_path.exists() or geo_path.exists():
                raise FileExistsError(
                    tr(
                        "Edge review output already exists.",
                        "Ya existen archivos de revisión de bordes.",
                    )
                )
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
                "shiftWarnings": warnings,
                **({"outlineGroups": groups} if groups is not None else {}),
            },
            "photo": {"data": photo, "corners": meta["corners"]},
            "draft": fc,
            "references": references,
        },
    )
    save(geo, fc)
    print(
        tr(
            f"{len(features)} {'outline' if len(features) == 1 else 'outlines'}. Open {review} in the review UI.",
            f"{len(features)} contornos. Abrí {review} en la interfaz de revisión.",
        )
    )


def ndvi(args):
    with (
        rasterio.open(args.red) as r,
        rasterio.open(args.nir) as n,
        rasterio.open(args.scl) as s,
    ):
        if not (r.crs and n.crs and s.crs):
            raise ValueError(tr("Missing band CRS.", "Falta el CRS de una banda."))
        if r.crs != n.crs or r.shape != n.shape or r.transform != n.transform:
            raise ValueError(
                tr(
                    "Red and NIR must share a grid.",
                    "Las bandas roja y NIR deben compartir la misma grilla.",
                )
            )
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
    write_crop(meta, Path.cwd(), args.out)


def write_crop(meta, directory, out):
    """Georeference a browser-supplied crop without reading outside the job."""
    if meta.get("file") not in ("sample.webp", "view.png"):
        raise ValueError(
            tr(
                "No map crop attached. Use an available RGB GeoTIFF.",
                "Falta el recorte de mapa. Usá un GeoTIFF RGB disponible.",
            )
        )
    if out.exists():
        raise FileExistsError(out)
    with Image.open(directory / meta["file"], formats=("PNG", "WEBP")) as image:
        if max(image.size) > 4096 or min(image.size) < 2:
            raise ValueError("Invalid crop dimensions.")
        if "A" in image.getbands() and image.getchannel("A").getextrema()[0] == 0:
            raise ValueError("The crop has uncovered pixels.")
        if all(low == high for low, high in image.getextrema()):
            raise ValueError("The crop is blank.")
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
    out.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(
        out,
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
    parser = argparse.ArgumentParser(
        description=tr(
            __doc__,
            "Prepará láminas de imágenes y reconstruí polígonos completos de techos a partir de trazados.",
        )
    )
    sub = parser.add_subparsers(required=True)
    p = sub.add_parser(
        "sample",
        help=tr(
            "Convert the attached map view or sample to GeoTIFF.",
            "Convertí a GeoTIFF la vista del mapa adjunta o la muestra.",
        ),
    )
    p.set_defaults(func=sample)
    p.add_argument("out", type=Path)
    p = sub.add_parser(
        "prepare",
        help=tr(
            "Make overlapping, georeferenced tracing sheets.",
            "Prepará láminas de trazado georreferenciadas y superpuestas.",
        ),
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
        help=tr(
            "Measured correction to supporting imagery, in grid metres.",
            "Corrección medida para las imágenes de apoyo, en metros de la grilla.",
        ),
    )
    p.add_argument("--source", required=True)
    p.add_argument(
        "--registration",
        choices=("auto", "patches", "translation", "off"),
        default="auto",
        help=tr(
            "Match supporting dates automatically. Use patches to skip optional AROSICS, translation for one shift per tile, or off to keep only supplied offsets.",
            "Alineá automáticamente las fechas de apoyo. Usá patches para omitir AROSICS, translation para aplicar un solo desplazamiento por tesela u off para usar solo los desplazamientos indicados.",
        ),
    )
    p.add_argument("--history", action="append", default=[], metavar="YYYY-MM-DD=TIFF")
    p.add_argument("--ndvi", type=Path)
    p.add_argument("--ndvi-date", type=day)
    p.add_argument("--cell", type=int, default=60)
    p.add_argument("--pad", type=int, default=20)
    p.add_argument("--pixels", type=int, default=1000)
    p.add_argument("--max-tiles", type=int, default=1000)
    p = sub.add_parser(
        "assemble",
        help=tr(
            "Collect drawings using centroid ownership.",
            "Reuní los trazados y asigná cada contorno según su centroide.",
        ),
    )
    p.set_defaults(func=assemble)
    p.add_argument(
        "--compare",
        type=Path,
        metavar="GEOJSON",
        help=tr(
            "Compare another frozen pass instead of the complete first pass.",
            "Compará con otra pasada cerrada en lugar de la primera pasada completa.",
        ),
    )
    p.add_argument("job", type=Path)
    p.add_argument(
        "--name", default="reviewed", choices=["first", "reviewed", "second"]
    )
    p = sub.add_parser(
        "ndvi",
        help=tr(
            "Compute masked NDVI using Sentinel-2 L2A bands.",
            "Calculá NDVI enmascarado con bandas de Sentinel-2 L2A.",
        ),
    )
    p.set_defaults(func=ndvi)
    for arg in ("red", "nir", "scl", "out"):
        p.add_argument(arg, type=Path)
    p.add_argument("--scale", type=float, required=True)
    p.add_argument("--offset", type=float, required=True)
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
