"""Импорт captured_20261211 (+20261206) в objects (source='avito_parser') с фильтрами и дедупом."""
import sys, json, re
sys.path.insert(0, '/opt/crb/app/avito-parser')
sys.path.insert(0, '/opt/findii')
sys.path.insert(0, '/opt/crb/app/parsers')

from pathlib import Path
from scrapers.avito_api_adapter import items_from_response_file
from parser_common import upsert

BAD_TYPE = re.compile(r'торгов|офис|псн|свободного назначения|retail', re.I)
TARGET_TYPE = re.compile(r'склад|производ|автосервис|цод|дата-?центр|цех|логистик|ангар', re.I)
GEO_OK = re.compile(r'волоколамск|истра|истринск|солнечногорск|красногорск|клинск|химки|зеленоград|сзао|митино|планерная|пятницкое|новорижск|сходн|тушино|водный|войковск|речной|крылатск|строгино|мякинино|кунцевск|молодёжн', re.I)

def extract(it):
    geo = it.get('geo') or {}
    loc = (it.get('location') or {}).get('name') or 'Москва'
    street = geo.get('formattedAddress') or ''
    refs = ' '.join(r.get('content','') for r in (geo.get('geoReferences') or []))
    addr = ', '.join(x for x in (loc, street) if x)
    title = str(it.get('title') or '')
    desc = str(it.get('description') or '')
    m = re.search(r'(\d[\d\s]*)\s*м²', title)
    area = float(re.sub(r"\s", "", m.group(1))) if m and re.search(r'\d', m.group(1)) else None
    pd = it.get('priceDetailed') or {}
    price = pd.get('value')
    metro = (geo.get('geoReferences') or [{}])[0].get('content') or ''
    return addr, refs, title, desc, area, price, metro

rows, seen = [], set()
for cap in ('captured_20261211', 'captured_20261206'):
    folder = Path('/opt/crb/app/avito-parser') / cap
    if not folder.exists(): continue
    for p in sorted(folder.glob('exchange-*.json')):
        try: items = items_from_response_file(p)
        except Exception: continue
        for it in items:
            ad_id = str(it.get('id') or '')
            if not ad_id or ad_id in seen: continue
            addr, refs, title, desc, area, price, metro = extract(it)
            blob_type = title + ' ' + desc[:150]
            if BAD_TYPE.search(title) and not TARGET_TYPE.search(title): continue
            if not TARGET_TYPE.search(blob_type): continue
            if not (GEO_OK.search(addr) or GEO_OK.search(refs) or GEO_OK.search(title)): continue
            rows.append({
                'title': title or f'Объект {ad_id}',
                'address': addr or 'Москва',
                'area': area,
                'price': float(price) if price else None,
                'price_type': '₽/мес',
                'description': f'Метро: {metro}. {desc[:600]}',
                'url': it.get('url') or f'https://www.avito.ru/moskva_i_mo/kommercheskaya_nedvizhimost/{ad_id}',
                'photos': [],
                'developer': None,
                'source': 'avito_parser',
            })
            seen.add(ad_id)

print('eligible candidates:', len(rows))
print(upsert(rows, 'Авито-парсер', source='avito_parser'))
