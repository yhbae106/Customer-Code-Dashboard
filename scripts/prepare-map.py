"""Rebuild the two public map assets offline. Run with Python 3 + GDAL/OGR.

Arguments are directories/files from the pinned public sources below.
No sales, account or contact data is an input.
"""
import collections
import gzip
import json
import math
from pathlib import Path
import re
import statistics
import sys
from osgeo import ogr

# https://github.com/KoreanDragons/lights-on-clinic-data/tree/219d63d2edb00e605edbb2c1f68f4e406b61b1f1/data/r
# https://github.com/southkorea/southkorea-maps/blob/fe65e05e549d04083e52f380a7e9166a8ea0a01e/kostat/2018/json/skorea-municipalities-2018-topo-simple.json
data_dir = Path(__file__).resolve().parents[1] / 'data'
source, topo_path, *extra = sys.argv[1:]
provinces = dict(zip('11 21 22 23 24 25 26 29 31 32 33 34 35 36 37 38 39'.split(),
                     '서울 부산 대구 인천 광주 대전 울산 세종 경기 강원 충북 충남 전북 전남 경북 경남 제주'.split()))


def save(name, obj):
    payload = json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode()
    (data_dir / name).write_bytes(gzip.compress(payload, mtime=0))


def city(province, district):
    # Use the city for city-level roads crossing ward boundaries. Harmonise
    # former and current wards in Incheon without merging unrelated roads.
    if province == '인천':
        if district in ['중구', '동구', '영종구', '제물포구']:
            return '중동'
        if district in ['서구', '검단구', '서해구']:
            return '서'
        if district == '남구':
            return '미추홀구'
    return re.sub('시[가-힣]+구$', '시', district.replace(' ', ''))


def distance(a, b):
    return math.hypot((a[0] - b[0]) * 90000, (a[1] - b[1]) * 111000)


def representative(coords):
    # Keep a real observation from a majority within 100 m. A tie between
    # separated candidates is not enough to place a building.
    if len(coords) == 1:
        return coords[0]
    med = [statistics.median(axis) for axis in zip(*coords)]
    best = min(coords, key=lambda a: (distance(a, med), a))
    if sum(distance(best, pt) <= 100 for pt in coords) > len(coords) / 2:
        return best


ogr.UseExceptions()
source_map = ogr.Open(topo_path)
outline = []
bounds = collections.defaultdict(list)
for feature in source_map.GetLayer():
    prov = provinces[feature['code'][:2]]
    district = feature['name']
    if district == '군위군':
        prov = '대구'
    shape = feature.GetGeometryRef()
    # Wide bounds tolerate changes in borders and the simplified coastline.
    bounds[(prov, city(prov, district))].append(shape.GetEnvelope())
    simple = json.loads(shape.SimplifyPreserveTopology(0.002).ExportToJson(
        ['COORDINATE_PRECISION=4']))
    polygons = simple['coordinates']
    outline.append([polygons] if simple['type'] == 'Polygon' else polygons)
save('kr-outline.bin', outline)

# A road name can contain spaces before a numbered branch. Keep 지하 and
# the minor building number, and discard suite/floor/phone/name information.
pattern = re.compile(r'^(?:[가-힣]+[읍면]\s+)?([가-힣a-zA-Z0-9.·ㆍ-]+(?:\s+\d+[가-힣0-9]*)?(?:로|길))\s*(지하)?\s*(\d+)(?:-(\d+))?(?=$|[^0-9-])')
addresses = collections.defaultdict(list)
regions = []
for file in sorted(Path(source).glob('r*.json')):
    obj = json.loads(file.read_text())
    prov, district = obj['s'], obj['n']
    area = city(prov, district)
    regions.append([prov, district, obj['y'], obj['x']])
    boxes = bounds[prov, area]
    assert boxes, (prov, area)
    for entry in obj['h'] + obj['p']:
        x, y = entry.get('x'), entry.get('y')
        match = pattern.match(entry.get('a', '').strip())
        if not x or not y or not match:
            continue
        if not any(w - .01 < x < e + .01 and s - .01 < y < n + .01 for w, e, s, n in boxes):
            continue
        road, basement, number, sub = match.groups()
        key = ' '.join([prov, area, road.replace(' ', '')]) + (basement or '')
        addresses[key, int(number), int(sub or 0)].append((x, y))

# Additional verified public street coordinates are kept with their source
# URLs so the same input is available for future offline rebuilds. No company
# names, account keys, staff, floor or contact details belong in the index.
if extra:
    supplements = json.loads(Path(extra[0]).read_text())
else:
    previous = data_dir / 'kr-addresses.bin'
    supplements = json.loads(gzip.decompress(previous.read_bytes()))['supplements'] if previous.exists() else []
for prov, district, road, num, sub, y, x, url in supplements:
    area = city(prov, district)
    assert re.fullmatch(r'https://(?:(?:ko\.)?findby\.co\.kr/details/[a-z0-9-]+|[a-z]+\.purpleo\.co\.kr/view/\d+)', url)
    assert any(w - .01 < x < e + .01 and s - .01 < y < n + .01 for w, e, s, n in bounds[prov, area])
    addresses[' '.join([prov, area, road]), num, sub] = [(x, y)]

roads = collections.defaultdict(list)
for (key, num, sub), points in sorted(addresses.items()):
    coord = representative(points)
    if coord:
        x, y = coord
        roads[key].extend([num, sub, round(y * 100000), round(x * 100000)])
assert len(regions) == 262 and len(addresses) > 50000
save('kr-addresses.bin', dict(regions=regions, roads=roads, supplements=supplements))
print(len(regions), 'areas,', sum(len(i) // 4 for i in roads.values()), 'address points')
