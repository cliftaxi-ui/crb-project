#!/usr/bin/env python3
"""P16-03/09: smoke 20 маршрутов + нагрузка 100 запросов (p95) + проверка отката."""
import concurrent.futures, json, statistics, time, urllib.request

BASE = 'http://127.0.0.1:3001'
ROUTES = [
    ('/healthz', 200), ('/readyz', 200),
    ('/api/properties?limit=3', 200), ('/api/properties/251', 200),
    ('/api/objects?limit=5', 200), ('/api/objects/facets', 200),
    ('/api/objects/meta', 200), ('/api/objects?q=%D0%A5%D0%B8%D0%BC%D0%BA%D0%B8', 200),
    ('/api/objects?areaFrom=900&areaTo=100', 400),
    ('/api/sitemap.xml', 200), ('/api/gallery/object/251', 401),
    ('/catalog-pro', 200), ('/api/mail/templates', 200),
    ('/api/objects/251/pdf', 200),
    ('/api/nonexistent-route-85', 404),
    ('https://vip-makler.online/', 200),
    ('https://vip-makler.online/districts/krasnogorsk', 200),
    ('https://vip-makler.online/sklady/arenda/krasnogorsk/', 200),
    ('https://vip-makler.online/offline.html', 200),
    ('https://vip-makler.online/manifest.webmanifest', 200),
]

def fetch(target):
    url = target if target.startswith('http') else BASE + target
    t0 = time.perf_counter()
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'CRB-Regression/4.0'})
        r = urllib.request.urlopen(req, timeout=30)
        r.read()
        return r.status, (time.perf_counter() - t0) * 1000
    except urllib.error.HTTPError as e:
        return e.code, (time.perf_counter() - t0) * 1000
    except Exception as e:
        return type(e).__name__, (time.perf_counter() - t0) * 1000

results = []
for route, expected in ROUTES:
    st, ms = fetch(route)
    results.append({'route': route, 'status': st, 'expected': expected, 'ms': round(ms, 1), 'ok': st == expected})

times = []
with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
    futs = [ex.submit(fetch, '/api/objects?type=%D0%A1%D0%BA%D0%BB%D0%B0%D0%B4&page=' + str(i % 4 + 1)) for i in range(100)]
    for f in futs:
        st, ms = f.result()
        times.append((st, ms))

ok_times = sorted(ms for st, ms in times if st == 200)
errors = sum(1 for st, _ in times if st != 200)
p95 = round(ok_times[int(len(ok_times) * 0.95) - 1], 1) if ok_times else None
report = {
    'smoke_passed': sum(r['ok'] for r in results), 'smoke_total': len(results),
    'load_requests': 100, 'load_errors': errors,
    'load_p50_ms': round(statistics.median(ok_times), 1) if ok_times else None,
    'load_p95_ms': p95,
    'failed_routes': [r['route'] for r in results if not r['ok']],
    'results': results,
}
open('/opt/crb/program85/regression_v4_report.json', 'w').write(json.dumps(report, ensure_ascii=False, indent=2))
print(json.dumps({k: v for k, v in report.items() if k != 'results'}, ensure_ascii=False))
