"""Common helpers for broker-catalog parsers: fetch, upsert with dedup, geocode."""
from __future__ import annotations

import json
import re
import time
import urllib.parse
import urllib.request

import psycopg2

DB = dict(dbname='crb_db', user='crb_user', password='CrB_80T0frlElfS2D4fL_bcJxfvq', host='127.0.0.1')
UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')

DEVELOPERS = {
    'mlp': 'МЛП', 'млп': 'МЛП',
    'segro': 'Сегро', 'сегро': 'Сегро',
    'rail logistic': 'Рейл Логистик', 'рейл логистик': 'Рейл Логистик',
    'malltech': 'Malltech', 'молттех': 'Malltech',
    'plt': 'ПЛТ', 'первая логистическая компания': 'ПЛТ',
    'hd южный': 'HD Южный', 'parametr': 'Parametr',
    'raven': 'Raven Russia', 'рейвен': 'Raven Russia',
}


def fetch(url: str, timeout: int = 30) -> str:
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Language': 'ru-RU,ru;q=0.9'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
    for enc in ('utf-8', 'windows-1251'):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode('utf-8', 'replace')


def identify_developer(title: str) -> str | None:
    low = (title or '').lower()
    for marker, name in DEVELOPERS.items():
        if marker in low:
            return name
    return None


def norm_addr(a: str) -> str:
    return re.sub(r'[^а-яa-z0-9]', '', (a or '').lower().replace('ё', 'е'))


def upsert(rows: list[dict], broker_name: str) -> dict:
    """Дедуп по (адрес, площадь): новые — INSERT, существующие — UPDATE данных."""
    conn = psycopg2.connect(**DB)
    cur = conn.cursor()
    stats = {'inserted': 0, 'updated': 0, 'skipped': 0}
    for row in rows:
        dev = row.get('developer') or identify_developer(row.get('title', ''))
        owner_type = 'девелопер' if dev else 'брокер'
        cur.execute(
            """INSERT INTO objects (source, broker_name, developer, owner_type, verified,
                       title, address, area_m2, price_rub, price_type, description,
                       phone, email, url, photos)
               VALUES ('broker_catalog', %s, %s, %s, false, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
               ON CONFLICT (lower(regexp_replace(coalesce(address,''), '[^а-яa-z0-9]', '', 'g')),
                            coalesce(area_m2, 0))
               DO UPDATE SET title=EXCLUDED.title, price_rub=EXCLUDED.price_rub,
                             price_type=EXCLUDED.price_type, description=EXCLUDED.description,
                             phone=COALESCE(objects.phone, EXCLUDED.phone),
                             email=COALESCE(objects.email, EXCLUDED.email),
                             url=EXCLUDED.url, photos=EXCLUDED.photos,
                             broker_name=EXCLUDED.broker_name,
                             developer=COALESCE(objects.developer, EXCLUDED.developer),
                             owner_type=CASE WHEN objects.developer IS NOT NULL THEN objects.owner_type
                                             ELSE EXCLUDED.owner_type END,
                             updated_at=now()
               RETURNING (xmax = 0) AS inserted""",
            (broker_name, dev, owner_type, row.get('title'), row.get('address'),
             row.get('area'), row.get('price'), row.get('price_type'), row.get('description'),
             row.get('phone'), row.get('email'), row.get('url'),
             json.dumps(row.get('photos') or [], ensure_ascii=False)))
        if cur.fetchone()[0]:
            stats['inserted'] += 1
        else:
            stats['updated'] += 1
    conn.commit()
    conn.close()
    return stats


def geocode_missing(prefix: str = '') -> tuple[int, int]:
    """Геокодирование через Nominatim объектов без координат. Rate-limit 1.05с."""
    conn = psycopg2.connect(**DB)
    cur = conn.cursor()
    cur.execute("SELECT id, address FROM objects WHERE lat IS NULL AND address IS NOT NULL AND address <> ''")
    rows = cur.fetchall()
    ok = fail = 0
    for oid, addr in rows:
        q = addr.strip()
        q = re.sub(r'(?i)\bул\.?', 'Улица', q)
        q = re.sub(r'(?i)\bш\.?', 'Шоссе', q)
        params = urllib.parse.urlencode({'q': q, 'format': 'json', 'limit': 1, 'countrycodes': 'ru'})
        req = urllib.request.Request('https://nominatim.openstreetmap.org/search?' + params,
                                     headers={'User-Agent': 'vip-makler-bot/1.0'})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                data = json.loads(r.read())
            if data:
                cur.execute('UPDATE objects SET lat=%s, lon=%s WHERE id=%s',
                            (float(data[0]['lat']), float(data[0]['lon']), oid))
                conn.commit(); ok += 1
            else:
                fail += 1
        except Exception:
            fail += 1
        time.sleep(1.05)
    conn.close()
    return ok, fail
