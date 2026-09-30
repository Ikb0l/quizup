"""Generate a lightweight, seamless SVG search backdrop from our Natural Earth data.

Run from any directory with Python 3. No network or third-party packages needed.
Coordinates use a Mercator projection shared with SearchWorldMap.tsx.
"""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'server/content/geography-images-uz-20260927/sources/world.geojson'
OUTPUT = ROOT / 'client/public/art/search-globe-map.svg'
WIDTH, HEIGHT = 1000, 1000


def project(lon, lat):
    lat = max(-85, min(85, lat))
    return ((lon + 180) * WIDTH / 360,
            HEIGHT / 2 - WIDTH * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) / (2 * math.pi))


def simplify(points, tolerance=0.45):
    """Douglas-Peucker in projected pixels, retaining ring endpoints."""
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        ax, ay = points[first]
        bx, by = points[last]
        dx, dy = bx - ax, by - ay
        length = dx * dx + dy * dy
        farthest, distance = first, tolerance * tolerance
        for i in range(first + 1, last):
            x, y = points[i]
            t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / length)) if length else 0
            squared = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2
            if squared > distance:
                farthest, distance = i, squared
        if farthest != first:
            keep.add(farthest)
            stack.extend([(first, farthest), (farthest, last)])
    return [points[i] for i in sorted(keep)]


paths = []
for feature in json.loads(SOURCE.read_text())['features']:
    geometry = feature['geometry']
    polygons = [geometry['coordinates']] if geometry['type'] == 'Polygon' else geometry['coordinates']
    for polygon in polygons:
        rings = []
        for ring in polygon:
            points = [project(lon, lat) for lon, lat, *_ in ring]
            area = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(points, points[1:]))) / 2
            if area < 1.5:
                continue
            points = simplify(points)
            if len(points) >= 4:
                rings.append('M' + ' '.join(f'{x:.1f},{y:.1f}' for x, y in points) + 'Z')
        if rings:
            paths.append('<path d="' + ''.join(rings) + '"/>')

OUTPUT.write_text(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}" preserveAspectRatio="none">'
    '<!-- Natural Earth, public domain. See search-globe-map.LICENSE.txt. -->'
    '<g fill="#2e352d" stroke="#20261f" stroke-width=".4" stroke-linejoin="round" fill-rule="evenodd">'
    + ''.join(paths) + '</g></svg>\n'
)
print(f'{OUTPUT.name}: {len(paths)} polygons, {OUTPUT.stat().st_size:,} bytes')
