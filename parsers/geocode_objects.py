import re, time, json, urllib.request, urllib.parse, psycopg2
conn = psycopg2.connect(dbname='crb_db', user='crb_user', password='CrB_80T0frlElfS2D4fL_bcJxfvq', host='127.0.0.1')
cur = conn.cursor()
cur.execute("SELECT id, address FROM objects WHERE lat IS NULL AND address IS NOT NULL AND address <> '' ORDER BY id DESC LIMIT 300")
rows = cur.fetchall()
ok = 0
for oid, addr in rows:
    a = re.sub(r'(?i)\bул\.', 'улица', (addr or '').strip())
    a = re.sub(r'(\d+[А-ЯA-Z]?(?:к\s*\d+)?)\s*$', '', a).strip(' ,')
    if not a: continue
    q = urllib.parse.urlencode({'q': a, 'format': 'json', 'limit': 1, 'countrycodes': 'ru'})
    req = urllib.request.Request('https://nominatim.openstreetmap.org/search?' + q, headers={'User-Agent': 'vip-makler-bot/1.0'})
    try:
        with urllib.request.urlopen(req, timeout=10) as r: d = json.loads(r.read())
        if d:
            cur.execute('UPDATE objects SET lat=%s, lon=%s WHERE id=%s', (float(d[0]['lat']), float(d[0]['lon']), oid))
            conn.commit(); ok += 1
    except Exception: pass
    time.sleep(1.1)
print(f'geocoded {ok}/{len(rows)}')
