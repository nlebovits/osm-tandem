"""Prepare aligned image strips and a blank per-date ledger. Requires Pillow and Shapely 2."""

import argparse
import csv
import json
from datetime import date
from pathlib import Path

from language import tr
from PIL import Image, ImageDraw, ImageFont
from shapely import Polygon, STRtree, total_bounds
from shapely.affinity import translate


def load(path):
    layers = []
    records = json.loads(path.read_text(encoding="utf8"))
    if len(records) < 2:
        raise ValueError(
            tr("Provide at least two acquisitions", "Indicá al menos dos capturas")
        )
    for row in sorted(records, key=lambda r: r["date"]):
        day = date.fromisoformat(row["date"]).isoformat()
        if layers and day <= layers[-1][0]:
            raise ValueError(
                tr(
                    "Use unique acquisition dates in YYYY-MM-DD format",
                    "Usá fechas de captura únicas en formato YYYY-MM-DD",
                )
            )
        img = Image.open(path.parent / row["image"]).convert("RGB")
        if layers and img.size != layers[0][1].size:
            raise ValueError(
                tr(
                    "Put every image on the same grid before review",
                    "Alineá todas las imágenes en la misma grilla antes de la revisión",
                )
            )
        dx, dy = row["offset"]
        shapes = {}
        for item in row["roofs"]:
            key = str(item["id"])
            poly = Polygon(item["xy"], item.get("holes", []))
            if key in shapes or not key or not poly.is_valid or not poly.area > 0:
                raise ValueError(
                    tr(
                        f"Invalid polygon or repeated ID {day} {key}",
                        f"Polígono inválido o ID repetido {day} {key}",
                    )
                )
            x, y = poly.centroid.coords[0]
            if not (0 <= x < img.width and 0 <= y < img.height):
                raise ValueError(
                    tr(
                        f"Check pixel coordinates for {day} {key}",
                        f"Revisá las coordenadas de píxel de {day} {key}",
                    )
                )
            shapes[key] = translate(poly, dx, dy)
        layers.append((day, img, dx, dy, shapes))
    return layers


def groups(layers, threshold):
    polys = {(i, k): p for i, layer in enumerate(layers) for k, p in layer[4].items()}
    if not polys:
        return []
    edges = {k: set() for k in polys}
    keys = list(polys)
    tree = STRtree(list(polys.values()))
    for a, p in polys.items():
        for j in tree.query(p):
            b = keys[j]
            if a[0] >= b[0]:
                continue
            q = polys[b]
            if p.intersection(q).area >= threshold * min(p.area, q.area):
                edges[a].add(b)
                edges[b].add(a)
    result, seen = [], set()
    for seed in keys:
        if seed in seen:
            continue
        stack, members = [seed], [[] for _ in layers]
        while stack:
            node = stack.pop()
            if node in seen:
                continue
            seen.add(node)
            members[node[0]].append(node[1])
            stack.extend(edges[node] - seen)
        for ids in members:
            ids.sort()
        bounds = total_bounds(
            [polys[i, k] for i, ids in enumerate(members) for k in ids]
        )
        sizes = list(map(len, members))
        priority = 0 if max(sizes) > 1 else (1 if min(sizes) == 0 else 2)
        result.append((priority, tuple(bounds), members))
    return sorted(result, key=lambda r: (r[0], r[1][1], r[1][0], r[2]))


def render(layers, rows, out):
    side, head = 206, 28
    font = ImageFont.load_default(size=15)
    colors = ["#42ffee", "#ffdf41", "#ff82c7", "#ff9f63", "#99ff42"]
    with (out / "review.csv").open("x", newline="", encoding="utf8") as stream:
        writer = csv.writer(stream)
        writer.writerow(
            [
                "group",
                "capture",
                "original_ids",
                "original_count",
                "reviewed_count",
                "reason",
                "evidence",
                "sheet",
            ]
        )
        for start in range(0, len(rows), 5):
            page = rows[start : start + 5]
            name = f"sheet-{1 + start // 5:03d}.jpg"
            sheet = Image.new(
                "RGB", (len(layers) * side, (head + side) * len(page)), "#162a2a"
            )
            draw = ImageDraw.Draw(sheet)
            for j, (_, (l, t, r, b), members) in enumerate(page):
                number = start + j + 1
                width = max(72, 1.4 * max(r - l, b - t) + 12)
                x, y = (l + r - width) / 2, (t + b - width) / 2
                for i, (day, image, dx, dy, _shapes) in enumerate(layers):
                    ids = members[i]
                    writer.writerow(
                        [number, day, json.dumps(ids), len(ids), "", "", "", name]
                    )
                    px, py = i * side, j * (head + side)
                    draw.text(
                        (px + 6, py + 5), f"#{number}  {day}  ({len(ids)})", font=font
                    )
                    box = (x - dx, y - dy, x - dx + width, y - dy + width)
                    crop = image.transform(
                        (side - 2, side - 2),
                        Image.Transform.EXTENT,
                        box,
                        Image.Resampling.BICUBIC,
                        fillcolor="#334554",
                    )
                    sheet.paste(crop, (px, py + head))
            sheet.save(out / ("plain-" + name), quality=95)
            for j, (_, (l, t, r, b), members) in enumerate(page):
                width = max(72, 1.4 * max(r - l, b - t) + 12)
                x, y = (l + r - width) / 2, (t + b - width) / 2
                scale = (side - 2) / width
                for i, ids in enumerate(members):
                    for k, key in enumerate(ids):
                        poly = layers[i][4][key]
                        for ring in [poly.exterior, *poly.interiors]:
                            coords = [
                                (
                                    i * side + (u - x) * scale,
                                    j * (head + side) + head + (v - y) * scale,
                                )
                                for u, v in ring.coords
                            ]
                            draw.line(coords, colors[k % len(colors)], 2)
            sheet.save(out / name, quality=95)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description=tr(
            __doc__,
            "Prepará láminas de imágenes alineadas y un registro en blanco por fecha. Requiere Pillow y Shapely 2.",
        )
    )
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--threshold", type=float, default=0.30)
    args = parser.parse_args()
    if not 0 < args.threshold <= 1:
        parser.error(
            tr(
                "Use an overlap fraction in (0, 1]",
                "Usá una proporción de superposición en el intervalo (0, 1]",
            )
        )
    layers = load(args.manifest)
    rows = groups(layers, args.threshold)
    args.output.mkdir(parents=True, exist_ok=False)
    render(layers, rows, args.output)
    print(
        tr(
            f"{len(rows)} groups, {len(layers)} dates, {sum(len(d[4]) for d in layers)} outlines",
            f"{len(rows)} grupos, {len(layers)} fechas, {sum(len(d[4]) for d in layers)} contornos",
        )
    )
