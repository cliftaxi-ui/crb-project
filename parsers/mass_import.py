"""Расширенный импорт captured_* в objects (source='avito_parser').

Гео: Москва САО/СЗАО/Зеленоград + 9 округов МО. Типы: склады, производства,
автосервисы, пищевые производства, ЦОДы, общежития. Только аренда, >= 50 м².
Запись по одному объекту, статус 'Найдено' (на модерации).
"""
import sys, re, json
sys.path.insert(0, '/opt/crb/app/avito-parser')
sys.path.insert(0, '/opt/findii')
sys.path.insert(0, '/opt/crb/app/parsers')

from pathlib import Path
from scrapers.avito_api_adapter import items_from_response_file
import psycopg2
from parser_common import DB

BAD_TYPE = re.compile(r'офис|псн|торгов|свободного назначения|retail', re.I)
TARGET_TYPE = re.compile(r'склад|производ|автосервис|пищев|хлебопек|молочн|цех|цод|дата-?центр|общежити|хостел|ангар|логистик', re.I)
GEO_OK = re.compile(
    r'волоколамск|истра|истринск|солнечногорск|красногорск|клинск|клин\b|химки|зеленоград|звенигород|одинцово|одинцовск|'
    r'сзао|сао|митино|планерная|пятницкое|новорижск|сходн|тушино|тушинск|водный|войковск|речной|крылатск|строгино|мякинино|'
    r'кунцевск|молодёжн|сокол\b|аэропорт|динамо|петровско|тимирязевск|нахабино|дедовск|путилков|краснознаменск|голицын',
    re.I,
)

def extract(it):
    geo = it.get('geo') or {}
    loc = (it.get('location') or {}).get('name') or 'Москва'
    if not isinstance(loc, str): loc = 'Москва'
    street = geo.get('formattedAddress') or ''
    refs = ' '.join(r.get('content','') for r in (geo.get('geoReferences') or []))
    addr = ', '.join(x for x in (loc, street) if x)
    title = str(it.get('title') or '')
    desc = str(it.get('description') or '')
    m = re.search(r'(\d[\d\s]*)\s*м²', title)
    area = float(re.sub(r'\s', '', m.group(1))) if m and re.search(r'\d', m.group(1)) else None
    if not area:
        for p in (it.get('params') or []):
            if isinstance(p, dict) and 'м²' in str(p.get('value','')):
                mm = re.search(r'(\d[\d\s]*)', str(p['value']))
                if mm: area = float(re.sub(r'\s','',mm.group(1)))
    pd = it.get('priceDetailed') or {}
    price = pd.get('value')
    photos = []
    for key in ('images', 'photos'):
        v = it.get(key)
        if isinstance(v, list):
            for x in v:
                u = x.get('url') if isinstance(x, dict) else x
                if isinstance(u, str) and u.startswith('http'): photos.append(u)
    return addr, refs, title, desc, area, price, photos

def run():
    conn = psycopg2.connect(**DB)
    conn.autocommit = True
    cur = conn.cursor()
    seen = set()
    stats = {'inserted': 0, 'updated': 0, 'skipped_small': 0}
    for cap in ('captured_20261211', 'captured_20261206'):
        folder = Path('/opt/crb/app/avito-parser') / cap
        if not folder.exists(): continue
        for p in sorted(folder.glob('exchange-*.json')):
            try: items = items_from_response_file(p)
            except Exception: continue
            for it in items:
                ad_id = str(it.get('id') or '')
                if not ad_id or ad_id in seen: continue
                addr, refs, title, desc, area, price, photos = extract(it)
                if (BAD_TYPE.search(title) and not TARGET_TYPE.search(title)) or not TARGET_TYPE.search(title + ' ' + desc[:150]):
                    continue
                if not (GEO_OK.search(addr) or GEO_OK.search(refs) or GEO_OK.search(title)):
                    continue
                if area is not None and area < 50:
                    stats['skipped_small'] += 1
                    continue
                seen.add(ad_id)
                cur.execute(
                    """INSERT INTO objects (source, broker_name, developer, owner_type, verified, title, address,
                           area_m2, price_rub, price_type, description, url, photos, status)
                       VALUES ('avito_parser', 'Авито-парсер', NULL, 'брокер', false, %s, %s, %s, %s, '₽/мес', %s, %s, %s::jsonb, 'Найдено')
                       ON CONFLICT (lower(regexp_replace(coalesce(address,''), '[^а-яa-z0-9]', '', 'g')), coalesce(area_m2, 0))
                       DO UPDATE SET title=EXCLUDED.title, price_rub=EXCLUDED.price_rub, updated_at=now()""",
                    (title or f'Объект {ad_id}', addr or 'Москва', area, float(price) if price else None,
                     f'Метро: {refs[:80]}. {desc[:800]}',
                     it.get('url') or f'https://www.avito.ru/moskva_i_mo/kommercheskaya_nedvizhimost/{ad_id}',
                     json.dumps(photos[:10], ensure_ascii=False)),
                )
                stats['inserted'] += 1
    cur.execute("SELECT COUNT(*), COUNT(lat) FROM objects WHERE source='avito_parser'")
    total, geo = cur.fetchone()
    print(json.dumps({**stats, 'db_total': total, 'with_coords': geo}, ensure_ascii=False))

if __name__ == '__main__':
    run()
