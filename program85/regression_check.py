#!/usr/bin/env python3
"""P07-24 / P16-03: регрессионный smoke + нагрузочный замер p95 API /api/objects."""
import concurrent.futures, json, statistics, time, urllib.request

BASE = 'http://127.0.0.1:3001'
PAGES = [
    ('/healthz', 200), ('/readyz', 200),
    ('/api/properties?limit=5', 200),
    ('/api/objects?type=%D0%A1%D0%BA%D0%BB%D0%B0%D0%B4&areaFrom=300&areaTo=1000', 200),
    ('/api/objects/facets', 200),
    ('/api/objects?areaFrom=900&areaTo=100', 400),
    ('/catalog-pro', 200),
]

def fetch(path):
    t0 = time.perf_counter()
    try:
        r = urllib.request.urlopen(BASE + path, timeout=15)
        r.read()
        return r.status, (time.perf_counter() - t0) * 1000
    except urllib.error.HTTPError as e:
        return e.code, (time.perf_counter() - t0) * 1000

results = []
for path, expected in PAGES:
    st, ms = fetch(path)
    results.append({'check': path, 'status': st, 'expected': expected, 'ms': round(ms, 1), 'ok': st == expected})

load_times, errors = [], 0
def load_one(i):
    global errors
    st, ms = fetch('/api/objects?type=%D0%A1%D0%BA%D0%BB%D0%B0%D0%B4&page=' + str((i % 3) + 1))
    if st != 200: errors += 1
    return ms

with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
    load_times = list(ex.map(load_one, range(40)))

load_times.sort()
p95 = round(load_times[int(len(load_times) * 0.95) - 1], 1)
report = {
    'smoke_passed': sum(r['ok'] for r in results), 'smoke_total': len(results),
    'load_requests': 40, 'load_errors': errors, 'load_p50_ms': round(statistics.median(load_times), 1),
    'load_p95_ms': p95, 'results': results,
}
open('/opt/crb/program85/regression_report.json', 'w').write(json.dumps(report, ensure_ascii=False, indent=2))
print(json.dumps({k: v for k, v in report.items() if k != 'results'}, ensure_ascii=False))
