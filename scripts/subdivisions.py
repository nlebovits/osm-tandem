"""Compare two roof maps without choosing a winner or changing either one.

Adapted from Nicolás Lazo's osm-bsas-building-import migrations
120-contacts.sql and 130-live-groups.sql (MIT, © 2025 Nicolas Lazo).
Tandem uses the geometric tests only. The review order is specific to Tandem.
"""

from shapely import STRtree, union_all


def _components(a, b):
    # Nodes [0, n) refer to A, the rest to B. Include isolated outlines on
    # both sides so a gap in either pass can still be inspected.
    n = len(a)
    links = [set() for _ in range(n + len(b))]
    tree = STRtree(b)
    for i, p in enumerate(a):
        for j in tree.query(p).tolist():
            q = b[j]
            overlap = p.intersection(q).area
            if overlap >= 1 and overlap > 0.5 * min(p.area, q.area):
                links[i].add(n + j)
                links[n + j].add(i)

    seen = set()
    for seed in range(len(links)):
        if seed in seen:
            continue
        stack, left, right = [seed], [], []
        seen.add(seed)
        while stack:
            node = stack.pop()
            if node < n:
                left.append(node)
            else:
                right.append(node - n)
            for neighbor in links[node] - seen:
                seen.add(neighbor)
                stack.append(neighbor)
        yield sorted(left), sorted(right)


def compare_groups(a, b):
    """Return review groups of zero-based indices for valid polygons in metres.

    A 1:0 or 0:1 means no *strong* link. Weak overlaps can still exist.
    Compare the union on each side to avoid double-counting overlapping parts.
    """
    groups = []
    for left, right in _components(a, b):
        balanced, iou = False, 0.0
        if not left or not right:
            kind = "1:0" if left else "0:1"
            priority = 2
        else:
            x = a[left[0]] if len(left) == 1 else union_all([a[i] for i in left])
            y = b[right[0]] if len(right) == 1 else union_all([b[i] for i in right])
            common = x.intersection(y).area
            balanced = common > 0.5 * max(x.area, y.area)
            iou = min(1.0, common / (x.area + y.area - common))
            if len(left) == len(right) == 1:
                kind, priority = "1:1", 3 if balanced else 1
            elif len(left) > 1 and len(right) > 1:
                kind, priority = "N:M", 1
            else:
                kind = "1:N" if len(left) == 1 else "N:1"
                # A near-identical exterior can hide a disputed internal seam.
                priority = 0 if iou >= 0.8 else 1
        groups.append(
            {
                "a": left,
                "b": right,
                "kind": kind,
                "iou": iou,
                "balanced": balanced,
                "priority": priority,
            }
        )
    return sorted(groups, key=lambda g: g["priority"])
