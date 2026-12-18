"""Flag isolated changes in the measured translation between neighboring tiles."""

from math import dist, isfinite
from statistics import median

from language import tr

# Adapt the distance bands from Nicolás Lazo's bin/measure-offset.py. Each
# capture has its own local baseline. Never reuse CABA's city-wide vectors.
TOL = 0.6
FAR = 1.5


def _vector(record):
    # A supplied offset applies before matching. Its residual is not a shift.
    # A local warp can mask a poor bulk translation, so check the latter too.
    if (
        record.get("status") != "aligned"
        or record.get("method") == "manual"
        or record.get("fit", 0) < 3
        or record.get("checks", 0) < 2
    ):
        return None
    residuals = [record.get("after_m")]
    if record.get("local"):
        residuals.append(record.get("translation_m"))
    if any(r is None or not 0 <= r <= 0.55 for r in residuals):
        return None
    vector = record.get("east_m"), record.get("north_m")
    if all(isinstance(x, (int, float)) and isfinite(x) for x in vector):
        return vector
    return None


def check_shifts(tiles, registration):
    """Compare one job's accepted translations within each date, never move tiles.

    Require three immediate neighbors and at least two thirds of the usable
    neighbors within 0.6 m of their median. Flag deviations over 1.5 m unless
    another neighbor supports this tile, which can indicate a real patch.
    No warning also covers insufficient evidence and is not a verification.
    """
    grid = {(t["row"], t["col"]): t["id"] for t in tiles}
    shifts = {
        (key, day): vector
        for key, report in registration.items()
        for day, record in report["captures"].items()
        if (vector := _vector(record)) is not None
    }
    warnings = []
    for (row, col), key in grid.items():
        nearby = [
            grid.get((row + dr, col + dc))
            for dr in (-1, 0, 1)
            for dc in (-1, 0, 1)
            if dr or dc
        ]
        for day in registration.get(key, {}).get("captures", {}):
            current = shifts.get((key, day))
            if current is None:
                continue
            peers = {k: shifts[k, day] for k in nearby if (k, day) in shifts}
            if len(peers) < 3 or any(dist(current, p) <= TOL for p in peers.values()):
                continue
            center = [median(axis) for axis in zip(*peers.values(), strict=True)]
            support = [k for k, p in peers.items() if dist(p, center) <= TOL]
            delta = dist(current, center)
            if delta > FAR and len(support) >= 3 and 3 * len(support) >= 2 * len(peers):
                warnings.append(
                    {
                        "tile": key,
                        "date": day,
                        "reason": tr(
                            f"Shift differs from nearby tiles by {delta:.2f} m. Check stable landmarks.",
                            f"El desplazamiento difiere en {delta:.2f} m del de las teselas vecinas. Revisá puntos de referencia estables.",
                        ),
                        "measured_en_m": list(current),
                        "median_en_m": center,
                        "deviation_m": round(delta, 4),
                        "support": support,
                    }
                )
    return warnings
