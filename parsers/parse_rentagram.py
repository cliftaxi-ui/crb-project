"""Rentagram: каталог комплексов, страницы 1..N — название + город + телефоны."""
import re
import sys
import time
sys.path.insert(0, '/opt/crb/app/parsers')
from parser_common import fetch, upsert

BASE = 'https://rentagram.ru/skladskie-kompleksi/'
MAX_PAGES = 12

def clean(t):
    t = t.replace('&quot;', '"').replace('&mdash;', '—').replace('&laquo;', '«').replace('&raquo;', '»')
    return re.sub(r'\s+', ' ', t).strip()

def parse_page(page):
    url = BASE if page == 1 else f'{BASE}?page={page}'
    html = fetch(url)
    # карточка: obj-item с ссылкой на /arenda-skladskih-pomeshcheniy/<slug>/
    items = re.findall(
        r'<a[^>]+href="(https://rentagram\.ru/arenda-skladskih-pomeshcheniy/[a-z0-9-]+/)"[^>]*class="obj-item__service-value-link"[^>]*>(.{0,600}?)</a>',
        html, re.S)
    if not items:  # структура могла измениться — ищем просто по ссылкам
        links = sorted(set(re.findall(r'href="(https://rentagram\.ru/arenda-skladskih-pomeshcheniy/[a-z0-9-]+/)"', html)))
        items = [(l, '') for l in links if not l.endswith('pomeshcheniy/')]
    rows = []
    for href, inner in items:
        inner_txt = clean(re.sub(r'<[^>]+>', ' ', inner))
        m = re.search(r'([А-Яа-яA-Za-z«»"\'\-\s\d]+?)\s+(г\s+[А-Яа-я\-]+|Москва|Московская область)', inner_txt)
        title = clean(m.group(1)) if m else clean(inner_txt[:80])
        address = clean(m.group(2)) if m else ''
        nums = re.findall(r'([\d.,]+)\s*(тыс\.|млн\.)', inner_txt)
        area = price = None
        for val, unit in nums:
            v = float(val.replace(',', '.'))
            if unit == 'млн.' and area is None and 'м²' in inner_txt:
                area = v * 1_000_000
            elif unit == 'тыс.' and area is None:
                area = v * 1000
        rows.append({'title': title, 'address': address, 'area': area,
                     'url': href, 'price_type': 'аренда',
                     'description': inner_txt[:400]})
    return rows, html

def parse():
    html_first = None
    all_rows = []
    for page in range(1, MAX_PAGES + 1):
        try:
            rows, html_first = parse_page(page)
        except Exception as e:
            print('page', page, 'fail', repr(e)[:80])
            break
        if not rows:
            break
        print('page', page, '->', len(rows))
        all_rows.extend(rows)
        time.sleep(0.8)
    html = html_first or fetch(BASE)
    phones = sorted(set(re.findall(r'\+7\s?\d{3}\s?\d{3}[-\s]?\d{2}[-\s]?\d{2}', html)))
    emails = sorted(set(re.findall(r'[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}', html)))
    for r in all_rows:
        r['phone'] = phones[0] if phones else None
        r['email'] = emails[0] if emails else None
    return all_rows

if __name__ == '__main__':
    rows = parse()
    print('parsed:', len(rows))
    for r in rows[:3]:
        print(r['title'][:60], '|', r['address'][:40], '|', r.get('area'))
    stats = upsert(rows, 'Rentagram')
    print(stats)
