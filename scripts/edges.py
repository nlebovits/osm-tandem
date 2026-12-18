"""Find recurring straight edges and propose small, reviewable side moves.

All distances in the image algorithms refer to the 10 cm analysis grid.
The binary mask uses 20 cm cells. No new roof or wall is inferred here.
"""

from collections import defaultdict

import cv2 as cv
import numpy as np
from language import tr
from registration import Reference, norm
from scipy.spatial import cKDTree
from shapely import Polygon, STRtree, transform
from shapely.geometry import mapping
from skimage.feature import canny
from skimage.transform import probabilistic_hough_line


def contours(rgb, valid):
    a = cv.resize(norm(rgb), None, fx=0.5, fy=0.5, interpolation=cv.INTER_AREA)
    usable = cv.resize(
        valid.astype("uint8"), a.shape[1::-1], interpolation=cv.INTER_NEAREST
    )
    # Do not let boundaries of missing coverage turn into lines of evidence.
    usable = cv.erode(
        usable, np.ones((9, 9), np.uint8), borderType=cv.BORDER_CONSTANT, borderValue=0
    )
    e = canny(
        a.astype("f") / 255,
        sigma=1.28,
        low_threshold=0.055,
        high_threshold=0.145,
        mask=usable > 0,
    )
    d = cv.GaussianBlur(a, (0, 0), 1.28)
    angle = cv.phase(cv.Sobel(d, cv.CV_32F, 1, 0), cv.Sobel(d, cv.CV_32F, 0, 1)) % np.pi
    return e, angle


class Persistence:
    def __init__(self, rgb, valid):
        self.edges, d = contours(rgb, valid)
        self.votes = np.zeros_like(self.edges, np.uint16)
        self.y, self.x = np.where(self.edges)
        self.bins = np.rint(d[self.y, self.x] * 12 / np.pi).astype(int) % 12

    def add(self, rgb, valid):
        # A supporting capture casts at most one vote per target edge pixel.
        edges, d = contours(rgb, valid)
        ring = cv.getStructuringElement(cv.MORPH_ELLIPSE, (7, 7))
        for i in range(12):
            idx = self.bins == i
            mask = edges & (np.abs(np.cos(d - i * np.pi / 12)) >= 0.924)
            y, x = self.y[idx], self.x[idx]
            self.votes[y, x] += cv.dilate(mask.astype("uint8"), ring)[y, x]

    def mask(self):
        # Keep target pixels along straight segments with recurrent support
        # on at least 56% of the segment across two other acquisition dates.
        keep = np.zeros(self.edges.shape, np.uint8)
        supported = self.votes >= 2
        lines = probabilistic_hough_line(
            self.edges, threshold=10, line_length=12, line_gap=2, rng=172
        )
        for p, q in lines:
            length = max(abs(p[0] - q[0]), abs(p[1] - q[1])) + 1
            x, y = np.rint(np.linspace(p, q, length)).astype(int).T
            if np.mean(supported[y, x]) >= 0.56:
                cv.line(keep, p, q, 1, 3)
        return supported & (keep > 0)


def duplicate(gray, valid, prior):
    # Near-identical re-encodings of one image are not independent captures.
    for other, seen in prior:
        overlap = valid & seen
        if overlap.sum() < 0.8 * valid.sum():
            continue
        if cv.mean(cv.absdiff(gray, other), mask=overlap.astype("uint8"))[0] < 2.0:
            return True
    return False


class History:
    """Process one tile and one date at a time. Never alter the input files."""

    def __init__(self, folder, tile, crs, size, image, missing, mode):
        self.folder = folder
        self.mode = mode
        self.origin = (tile["left"], tile["top"])
        self.crs = crs
        self.width = round(size * 10)
        self.original = np.asarray(image)
        self.records = {}
        self.accepted = []
        if not 32 <= size <= 240:
            self.mode = "off"
            self.reason = "Use a padded tile between 32 and 240 metres for matching"
        elif mode == "off":
            self.reason = "Automatic registration disabled"
        else:
            rgb, valid = self.grid(image, missing)
            self.ref = Reference(rgb, valid)
            self.support = Persistence(rgb, valid)
            self.prior = [(cv.cvtColor(rgb, cv.COLOR_RGB2GRAY), valid)]

    def grid(self, image, missing):
        size = (self.width, self.width)
        return (
            cv.resize(np.asarray(image), size, interpolation=cv.INTER_LINEAR),
            cv.resize((~missing).astype("uint8"), size, interpolation=cv.INTER_NEAREST)
            > 0,
        )

    def add(self, day, image, missing, fixed):
        if self.mode == "off" or missing.all():
            self.records[day] = {
                "status": "context",
                "reason": self.reason if self.mode == "off" else "No coverage",
            }
            return
        rgb, valid = self.grid(image, missing)
        gray = cv.cvtColor(rgb, cv.COLOR_RGB2GRAY)
        if duplicate(gray, valid, self.prior):
            self.records[day] = {"status": "duplicate"}
            return
        aligned, mask, meta = self.ref.align(
            rgb, valid, self.origin, self.crs, self.mode, fixed
        )
        self.records[day] = meta
        if meta["status"] != "aligned":
            return
        gray = cv.cvtColor(aligned, cv.COLOR_RGB2GRAY)
        if duplicate(gray, mask, self.prior):
            meta["status"] = "duplicate"
            return
        self.prior.append((gray, mask))
        self.accepted.append(day)
        self.support.add(aligned, mask)
        path = self.folder / "aligned"
        path.mkdir(exist_ok=True)
        im = cv.resize(
            aligned, self.original.shape[1::-1], interpolation=cv.INTER_LINEAR
        )
        write_image(path / (day + ".png"), im)

    def finish(self):
        count = 0
        if len(self.accepted) >= 2:
            mask = self.support.mask()
            count = int(mask.sum())
            if count:
                write_image(self.folder / "edge-mask.png", mask.astype("uint8") * 255)
                overlay = self.original.copy()
                sel = cv.resize(
                    cv.dilate(mask.astype("uint8"), np.ones((2, 2), np.uint8)),
                    overlay.shape[1::-1],
                    interpolation=cv.INTER_NEAREST,
                )
                overlay[sel > 0] = [255, 209, 59]
                write_image(self.folder / "persistent.png", overlay)
        return {
            "captures": self.records,
            "aligned": self.accepted,
            "persistent_pixels": count,
        }


def write_image(path, im):
    from PIL import Image

    Image.fromarray(im).save(path)


def propose(tree, p):
    v = np.roll(p, -1, axis=0) - p
    length = np.linalg.norm(v, axis=1)
    if np.min(length) < 0.5:
        return p, []
    u = v / length[:, None]
    N = np.c_[-u[:, 1], u[:, 0]]
    shifts = np.zeros(len(p))
    evidence = []
    for i, (a, n, t, l) in enumerate(zip(p, N, u, length, strict=True)):
        if l < 28:
            continue
        neigh = tree.query_ball_point(a + t * l / 2, l / 2 + 6)
        q = tree.data[neigh] - a
        x = q @ t
        y = q @ n
        mask = (x > 2) & (x < l - 2) & (abs(y) < 6.25)
        x, y = x[mask], y[mask]
        if len(y) < 6:
            continue

        def frac(s, x=x, y=y, l=l):
            return min(
                1, len(np.unique(np.floor(x[abs(y - s) < 1.55] / 2))) * 2 / (l - 4)
            )

        s = max(np.arange(-4.5, 4.6, 0.5), key=lambda z: frac(z) - 0.016 * abs(z))
        on = abs(y - s) < 1.55
        if sum(on) < 6:
            continue
        s = np.clip(np.median(y[on]), -4.5, 4.5)
        if abs(s) < 1.55 or frac(s) < 0.47 or frac(s) < frac(0) + 0.22:
            continue
        # Both endpoints must have well-defined intersections with their neighbors.
        if max(abs(n @ N[(i + 1) % len(p)]), abs(n @ N[i - 1])) > 0.65:
            continue
        shifts[i] = s
        evidence.append(
            (i, round(float(s * 0.1), 3), round(frac(0), 3), round(frac(s), 3))
        )
    if not evidence:
        return p, []
    new = p.copy()
    for i in range(len(p)):
        if shifts[i] or shifts[i - 1]:
            new[i] += np.linalg.solve(N[[i - 1, i]], shifts[[i - 1, i]])
    g = Polygon(p)
    h = Polygon(new)
    if (
        not h.is_valid
        or abs(h.area / g.area - 1) > 0.11
        or np.max(np.linalg.norm(new - p, axis=1)) > 6
        or h.hausdorff_distance(g) > 5.5
        or np.min(np.sum((np.roll(new, -1, axis=0) - new) * u, axis=1) / length) < 0.45
    ):
        return p, []
    return new, evidence


def suggestions(job, meta, features, geoms, region, back):
    """Build a separate WGS84 comparison layer. Never replace draft geometry."""
    by_tile = defaultdict(list)
    for idx, f in enumerate(features):
        by_tile[f["properties"]["tile"]].append(idx)
    tree = STRtree(geoms)
    moved = {}
    rows = []
    suspect = {w["tile"] for w in meta.get("shiftWarnings", ())}
    for tile in meta["tiles"]:
        key = tile["id"]
        # A persistent edge mask can include a questionable supporting date.
        if key in suspect:
            continue
        if (
            not tile.get("registration", {}).get("persistent_pixels")
            or key not in by_tile
        ):
            continue
        mask = cv.imread(str(job / key / "edge-mask.png"), cv.IMREAD_GRAYSCALE)
        if mask is None:
            raise ValueError(
                tr(
                    f"Missing edge mask for {key}",
                    f"Falta la máscara de bordes de {key}",
                )
            )
        points = cKDTree(np.argwhere(mask > 0)[:, ::-1] * 2 + 1)
        origin = np.array([tile["left"], tile["top"]])
        for i in by_tile[key]:
            g = geoms[i]
            p = (np.asarray(g.exterior.coords)[:-1] - origin) * [10, -10]
            new, edits = propose(points, p)
            if not edits:
                continue
            if np.any(new < 0) or np.any(new > (meta["cell"] + 2 * meta["pad"]) * 10):
                continue
            h = Polygon(origin + new * [0.1, -0.1])
            cx, cy = h.centroid.coords[0]
            if not region.covers(h.centroid):
                continue
            if not (
                tile["left"] + meta["pad"]
                <= cx
                < tile["left"] + meta["pad"] + meta["cell"]
                and tile["top"] - meta["pad"] - meta["cell"]
                < cy
                <= tile["top"] - meta["pad"]
            ):
                continue
            # A user may accept any subset. Test against both original and
            # already-proposed neighbors, including across tile ownership seams.
            neighbors = tree.query(h.buffer(1.25))
            if any(
                j != i
                and (
                    g.distance(geoms[j]) < 0.025
                    or h.intersection(geoms[j]).area > 1e-5
                    or (j in moved and h.intersection(moved[j]).area > 1e-5)
                )
                for j in neighbors
            ):
                continue
            moved[i] = h
            f = features[i]
            f["properties"]["edgeMoves"] = [
                {"side": j, "offset_m": d, "before": a, "after": b}
                for j, d, a, b in edits
            ]
            rows.extend([[f["id"], *edit] for edit in edits])
    if not moved:
        return None
    comparison = []
    for i, f in enumerate(features):
        item = {
            "type": "Feature",
            "id": f["id"],
            "properties": {},
            "geometry": f["geometry"],
        }
        if i in moved:
            item["geometry"] = mapping(transform(moved[i], back, interleaved=False))
            item["properties"]["original"] = f["geometry"]
        comparison.append(item)
    return {
        "type": "FeatureCollection",
        "name": "Suggested edges",
        "kind": "edge-proposals",
        "features": comparison,
        "changed": len(moved),
    }, rows
