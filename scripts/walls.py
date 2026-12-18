"""Review shared walls in projected metres across all tiles in a job.

Adapted from Nicolás Lazo's osm-bsas-building-import migrations
088-coverage-groups, 090-clean-coverage, 100-simplify-coverage and
102-gate-coverage. Keep every original roof and only suggest edits.
"""

import shapely as sh
from language import tr

SNAP = 0.22
GAP = 0.022


def _groups(geoms):
    """Include neighbours of neighbours, even across tile boundaries."""
    tree = sh.STRtree(geoms)
    seen = set()
    for seed in range(len(geoms)):
        if seed in seen:
            continue
        seen.add(seed)
        pending = [seed]
        group = []
        while pending:
            i = pending.pop()
            group.append(i)
            # GEOS 3.9 supports the bounding box query but lacks dwithin.
            x, y, a, b = geoms[i].bounds
            bounds = sh.box(x - SNAP, y - SNAP, a + SNAP, b + SNAP)
            for j in tree.query(bounds):
                j = int(j)
                if j not in seen and geoms[i].distance(geoms[j]) <= SNAP:
                    seen.add(j)
                    pending.append(j)
        if len(group) > 1:
            yield sorted(group)


def _propose(polys):
    cleaned = sh.coverage_clean(
        polys, gap_width=GAP, snapping_distance=SNAP, merge_strategy="max_area"
    )
    if len(cleaned) != len(polys) or any(
        p.geom_type != "Polygon" or p.is_empty or not p.is_valid for p in cleaned
    ):
        return {}
    if not sh.coverage_is_valid(cleaned):
        return {}
    result = sh.coverage_simplify(cleaned, SNAP, simplify_boundary=False)
    if not sh.coverage_is_valid(result):
        return {}

    # Subsets cannot create contacts with other roofs. Together they must
    # cover the same ground, so no alley, courtyard or exterior eave moves.
    changes = {}
    for i, (old, new) in enumerate(zip(polys, result, strict=True)):
        if old.equals_exact(new, 0, normalize=True):
            continue
        if (
            new.geom_type != "Polygon"
            or new.is_empty
            or not new.is_valid
            or len(new.interiors) != len(old.interiors)
            or not old.covers(new)
            or new.area < 0.95 * old.area
            or not old.boundary.buffer(SNAP).covers(new.boundary)
            or not new.boundary.buffer(SNAP).covers(old.boundary)
        ):
            return {}
        changes[i] = new
    if not sh.union_all(polys).equals(sh.coverage_union_all(result)):
        return {}

    # An overlap must resolve to a shared wall, never a corner or a split.
    tree = sh.STRtree(polys)
    for i in changes:
        for j in tree.query(polys[i], predicate="intersects"):
            if i == j:
                continue
            contact = result[i].intersection(result[j])
            if contact.is_empty or (
                polys[i].intersection(polys[j]).length > 0 and contact.length == 0
            ):
                return {}
    return changes


def review_walls(geoms):
    """Return (review reasons, optional replacement polygons) by input index."""
    flags, proposals = {}, {}
    reason = tr(
        "Check shared wall or narrow gap", "Revisá la medianera o el espacio angosto"
    )
    for group in _groups(geoms):
        polys = [geoms[i] for i in group]
        try:
            edges = sh.coverage_invalid_edges(polys, gap_width=GAP)
            issues = [i for i, e in zip(group, edges, strict=True) if not e.is_empty]
            if not issues:
                continue
            flags.update(dict.fromkeys(issues, reason))
            cleaner = getattr(sh, "coverage_clean", None)
            if sh.geos_version < (3, 14) or not callable(cleaner):
                continue
            for k, poly in _propose(polys).items():
                flags[group[k]] = reason
                proposals[group[k]] = poly
        except sh.errors.ShapelyError:
            # A GEOS failure or older build should never prevent handoff.
            flags.update(dict.fromkeys(group, reason))
    return flags, proposals
