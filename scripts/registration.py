"""Register a supporting image to a fixed target in a north-up 10 cm analysis grid.

Deltas move supporting pixels to the right and down. All thresholds below are
in analysis pixels, independent of the drawing canvas and the input CRS.
"""

import warnings
from functools import lru_cache

import cv2 as cv
import numpy as np
from scipy.spatial import cKDTree
from scipy.spatial.distance import cdist

cv.setNumThreads(1)


def norm(rgb):
    gray = cv.cvtColor(rgb, cv.COLOR_RGB2GRAY)
    return cv.createCLAHE(clipLimit=1.6, tileGridSize=(6, 6)).apply(gray)


def gradient(image):
    blurred = cv.GaussianBlur(image, (0, 0), 1.85)
    return cv.magnitude(*[cv.Sobel(blurred, cv.CV_32F, i, 1 - i) for i in [0, 1]])


def sift(gray, valid):
    mask = cv.erode(valid.astype("uint8"), np.ones((17, 17), np.uint8))
    return cv.SIFT_create(nfeatures=3200, contrastThreshold=0.022).detectAndCompute(
        gray, mask
    )


def translation(keypoints, aux, valid):
    """Vote on translations only. A second, distributed patch check follows."""
    ka, da = keypoints
    kb, db = sift(aux, valid)
    if da is None or db is None or min(len(da), len(db)) < 2:
        return None, 0
    pairs = cv.BFMatcher().knnMatch(da, db, k=2)
    shifts = np.array(
        [
            np.subtract(ka[m.queryIdx].pt, kb[m.trainIdx].pt)
            for m, n in pairs
            if m.distance < n.distance * 0.805
        ]
    ).reshape(-1, 2)
    shifts = shifts[np.linalg.norm(shifts, axis=1) < 90]
    if len(shifts) < 4:
        return None, len(shifts)
    tree = cKDTree(shifts)
    votes = tree.query_ball_point(shifts, 10, return_length=True)
    inliers = tree.query_ball_point(shifts[votes.argmax()], 10)
    return (np.median(shifts[inliers], axis=0) if len(inliers) >= 4 else None), len(
        inliers
    )


def coarse_gradient(a, b):
    # Fallback for captures without enough distinct feature descriptors.
    radius = min(90, min(a.shape) // 5)
    scores = cv.matchTemplate(a, b[radius:-radius, radius:-radius], cv.TM_CCOEFF_NORMED)
    _, score, _, (x, y) = cv.minMaxLoc(scores)
    if score < 0.10 or min(x, y, 2 * radius - x, 2 * radius - y) < 2:
        return np.zeros(2)
    return np.array([x - radius, y - radius], float)


def shift_image(im, delta, mask=False):
    return cv.warpAffine(
        im,
        np.float32([[1, 0, delta[0]], [0, 1, delta[1]]]),
        im.shape[1::-1],
        flags=cv.INTER_NEAREST if mask else cv.INTER_LINEAR,
    )


def correlate(a, b, x, y):
    # Find this reference patch in the older image and reverse-check the match.
    r = 56
    s = 20

    def once(a, b, x, y):
        cost = cv.matchTemplate(
            b[y - r - s : y + r + s, x - r - s : x + r + s],
            a[y - r : y + r, x - r : x + r],
            cv.TM_CCOEFF_NORMED,
        )
        _, score, _, (u, v) = cv.minMaxLoc(cost)
        if score < 0.29 or min(u, v, 2 * s - u, 2 * s - v) < 2:
            return None
        ys, xs = np.ogrid[: 2 * s + 1, : 2 * s + 1]
        if cost[(xs - u) ** 2 + (ys - v) ** 2 > 65].max() > score - 0.035:
            return None

        def frac(l, r):
            return (r - l) / (2 * max(2 * score - l - r, 1e-8))

        return np.array(
            [
                s - u - frac(cost[v, u - 1], cost[v, u + 1]),
                s - v - frac(cost[v - 1, u], cost[v + 1, u]),
            ]
        ), score

    c = once(a, b, x, y)
    if c is None:
        return
    d, z = c
    back = once(b, a, x - round(d[0]), y - round(d[1]))
    if back is None or np.linalg.norm(d + back[0]) > 1.8:
        return
    return [x, y, *d, z]


def field(data, pts, leave=False):
    # Reject isolated matches. Smooth over nearby stable points, shrinking unsupported shifts toward zero.
    d = cdist(pts, data[:, :2])
    w = np.exp(-0.5 * (d / 163) ** 2) * np.clip(data[:, 4], 0.15, 0.85)
    if leave:
        np.fill_diagonal(w, 0)

    def mean(w):
        return w @ data[:, 2:4] / (w.sum(1, keepdims=True) + 0.22)

    avg = mean(w)
    w = w / (1 + (np.linalg.norm(avg[:, None] - data[None, :, 2:4], axis=2) / 5) ** 2)
    return mean(w)


def patches(a, b, valid):
    """Reserve interleaved check patches, distinct from the fitting set."""
    h, w = a.shape
    fit, check = [], []
    for j, y in enumerate(range(107, h - 100, 145)):
        for i, x in enumerate(range(107, w - 100, 145)):
            if not valid[y - 96 : y + 96, x - 96 : x + 96].all():
                continue
            match = correlate(a, b, x, y)
            if match is not None:
                (check if (2 * j + i) % 4 == 1 else fit).append(match)
    return tuple(np.asarray(rows, float).reshape(-1, 5) for rows in (fit, check))


@lru_cache(maxsize=1)
def optional_backend():
    try:
        from arosics import COREG_LOCAL
        from geoarray import GeoArray

        return GeoArray, COREG_LOCAL
    except (ImportError, OSError, RuntimeError, ValueError):
        return None


def arosics_points(a, b, valid, origin, crs):
    """Run AROSICS on a reduced grid in the tile's actual projected CRS."""
    GeoArray, COREG_LOCAL = optional_backend()

    def geo(image):
        small = cv.resize(
            np.where(valid, np.maximum(image, 1), 0),
            None,
            fx=1 / 3,
            fy=1 / 3,
            interpolation=cv.INTER_AREA,
        )
        return GeoArray(
            small,
            geotransform=(origin[0], 0.3, 0, origin[1], 0, -0.3),
            projection=crs.to_wkt(version="WKT1_GDAL"),
            nodata=0,
        )

    reg = COREG_LOCAL(
        geo(a),
        geo(b),
        grid_res=52,
        window_size=(64, 64),
        max_shift=7,
        tieP_filter_level=1,
        min_reliability=35,
        nodata=(0, 0),
        calc_corners=False,
        CPUs=1,
        progress=False,
        q=True,
    )
    tb = reg.CoRegPoints_table
    keep = tb[
        (tb.RELIABILITY >= 35) & (tb.X_SHIFT_PX.abs() <= 7) & (tb.Y_SHIFT_PX.abs() <= 7)
    ]
    v = keep[["X_IM", "Y_IM", "X_SHIFT_PX", "Y_SHIFT_PX", "RELIABILITY"]].to_numpy(
        dtype=float
    )
    v[:, :4] *= 3
    v[:, 4] /= 100
    return v[np.isfinite(v).all(axis=1)]


def local_field(fit, check, extra, valid):
    # Reserve check patches even when mixing two independent matchers.
    h, w = valid.shape
    extra = np.array(
        [
            p
            for p in extra
            if 96 < p[0] < w - 96
            and 96 < p[1] < h - 96
            and valid[
                int(p[1]) - 96 : int(p[1]) + 96, int(p[0]) - 96 : int(p[0]) + 96
            ].all()
        ],
        float,
    ).reshape(-1, 5)
    if len(check) and len(extra):
        extra = extra[cdist(extra[:, :2], check[:, :2], "chebyshev").min(1) > 155]
    data = np.vstack([fit, extra])
    if len(data) < 6 or len(check) < 2:
        return None
    good = np.linalg.norm(data[:, 2:4] - field(data, data[:, :2], True), axis=1) < 7.5
    data = data[good]
    if len(data) < 6:
        return None
    old = np.linalg.norm(data[:, 2:4], axis=1)
    new = np.linalg.norm(data[:, 2:4] - field(data, data[:, :2], True), axis=1)
    if np.mean(new) >= np.mean(old) - 0.10 or np.median(new) >= np.median(old):
        return None
    # Improvements on the fitting points alone aren't sufficient.
    before = np.linalg.norm(check[:, 2:4], axis=1)
    after = np.linalg.norm(check[:, 2:4] - field(data, check[:, :2]), axis=1)
    if np.median(after) >= np.median(before) or after.mean() > before.mean():
        return None
    return data


def maps(shape, delta, data):
    h, w = shape
    yy, xx = np.mgrid[0:h, 0:w].astype("f")
    if data is not None:
        gy, gx = np.mgrid[0:h:32, 0:w:32]
        xy = np.c_[gx.ravel(), gy.ravel()]
        d = field(data, xy).reshape(*gx.shape, 2).astype("f")
        flow = cv.remap(
            d, xx / 32, yy / 32, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE
        )
        xx -= flow[:, :, 0]
        yy -= flow[:, :, 1]
    return xx - np.float32(delta[0]), yy - np.float32(delta[1])


def median_m(residual):
    return (
        round(float(np.median(np.linalg.norm(residual, axis=1))) / 10, 4)
        if len(residual)
        else None
    )


class Reference:
    def __init__(self, rgb, valid):
        self.valid = valid
        self.gray = norm(rgb)
        self.gradient = gradient(self.gray)
        self.keys = sift(self.gray, valid)

    def align(self, rgb, valid, origin, crs, mode="auto", fixed=False):
        """Return aligned RGB, usable pixels and an auditable decision per date."""
        raw = norm(rgb)
        if not (valid & self.valid).any():
            return rgb, valid, {"status": "context", "reason": "No common valid area"}
        delta, matches = translation(self.keys, raw, valid)
        method = "sift"
        if delta is None:
            method = "gradient"
            delta = coarse_gradient(self.gradient, gradient(raw))
        if fixed:
            method = "manual"
            delta = np.zeros(2)
        elif np.linalg.norm(delta) < 0.7:
            delta = np.zeros(2)
        shifted = shift_image(raw, delta)
        common = self.valid & (shift_image(valid.astype("uint8"), delta, True) > 0)
        fit, check = patches(self.gradient, gradient(shifted), common)
        points = np.vstack([fit, check])
        meta = {
            "status": "context",
            "method": method,
            "matches": matches,
            "fit": len(fit),
            "checks": len(check),
            "east_m": 0.0,
            "north_m": 0.0,
            "local": False,
            "arosics": "off",
        }

        def reject(reason):
            # A correction can fail even when the original georeferencing was
            # good. Recheck the unmodified pair before discarding that date.
            if not fixed and np.linalg.norm(delta) > 0:
                base, held = patches(self.gradient, gradient(raw), self.valid & valid)
                if (
                    len(base) >= 4
                    and len(held) >= 2
                    and min(np.ptp(base[:, :2], axis=0)) >= 140
                ):
                    score = median_m(held[:, 2:4])
                    if score <= 0.55 and median_m(base[:, 2:4]) <= 0.55:
                        return (
                            rgb,
                            valid,
                            {
                                "status": "aligned",
                                "method": "unchanged",
                                "reason": reason,
                                "fit": len(base),
                                "checks": len(held),
                                "before_m": score,
                                "after_m": score,
                                "east_m": 0.0,
                                "north_m": 0.0,
                                "local": False,
                            },
                        )
            return rgb, valid, dict(meta, reason=reason)

        if len(points) < 4 or min(np.ptp(points[:, :2], axis=0)) < 140:
            return reject("Too few distributed patch matches")
        if not fixed:
            # Remove the median residual translation before fitting any warp.
            correction = np.median(
                fit[:, 2:4] if len(fit) >= 3 else points[:, 2:4], axis=0
            )
            if np.linalg.norm(correction) > 0.7:
                delta = delta + correction
                if np.linalg.norm(delta) > 90:
                    return reject("Shift exceeds 9 m")
                shifted = shift_image(raw, delta)
                common = self.valid & (
                    shift_image(valid.astype("uint8"), delta, True) > 0
                )
                fit, check = patches(self.gradient, gradient(shifted), common)
                points = np.vstack([fit, check])
                meta.update(fit=len(fit), checks=len(check))
        if len(points) < 4 or min(np.ptp(points[:, :2], axis=0)) < 140:
            return reject("Unstable shift")
        extra = []
        if mode == "auto" and not fixed and len(check) >= 2:
            meta["arosics"] = "unavailable"
            if optional_backend():
                try:
                    with warnings.catch_warnings():
                        warnings.simplefilter("ignore")
                        extra = arosics_points(self.gray, shifted, common, origin, crs)
                    meta["arosics"] = len(extra)
                except Exception as exc:  # noqa: BLE001 - optional GDAL drivers raise backend-specific exceptions.
                    # Optional GDAL stack or an unsuitable scene. Retain the native checks.
                    meta["arosics"] = "skipped: " + type(exc).__name__
        data = (
            local_field(fit, check, extra, common)
            if not fixed and mode != "translation"
            else None
        )
        sample = check if len(check) >= 2 else points
        residual = sample[:, 2:4].copy()
        meta.update(
            before_m=median_m(residual + delta), translation_m=median_m(residual)
        )
        if data is not None:
            residual -= field(data, sample[:, :2])
        meta["after_m"] = median_m(residual)
        if meta["after_m"] > 0.55 or median_m(points[:, 2:4]) > 1.0:
            return reject("Residual mismatch")
        if np.linalg.norm(delta) >= 1 and meta["after_m"] >= meta["before_m"]:
            return reject("Unverified translation")
        xx, yy = maps(raw.shape, delta, data)
        aligned = cv.remap(rgb, xx, yy, cv.INTER_LINEAR)
        mask = cv.remap(valid.astype("uint8"), xx, yy, cv.INTER_NEAREST) > 0
        meta.update(
            status="aligned",
            east_m=round(float(delta[0]) / 10, 4),
            north_m=round(float(-delta[1]) / 10, 4),
            local=data is not None,
            control_points=len(data) if data is not None else 0,
        )
        return aligned, mask, meta
