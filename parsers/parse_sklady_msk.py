"""sklady-msk.ru: карточки /arenda/<slug>-<id>/ — адрес + блоки предложений (площадь, цена)."""
import re
import sys
import time
sys.path.insert(0, '/opt/crb/app/parsers')
from parser_common import fetch, upsert

LIST = 'https://sklady-msk.ru/skladskie-kompleksy/arenda/'
MAX_PAGES = 25

def card_urls(html):
    return sorted(set(re.findall(r'href="(/skladskie-kompleksy/arenda/[a-z0-9-]+-\d+)"', html)))

def parse_card(url):
    html = fetch('https://sklady-msk.ru' + url)
    ma = re.search(r'Адрес\s*</[^>]+>\s*<[^>]+>([^<]+)', html)
    if not ma:
        ma = re.search(r'Адрес\s*([^<]{10,250})', html)
    address = re.sub(r'\s+', ' ', ma.group(1)).strip() if ma else ''
    title_m = re.search(r'<h1[^>]*>([^<]+)', html)
    title = re.sub(r'\s+', ' ', title_m.group(1)).strip() if title_m else url.rsplit('-', 1)[0].split('/')[-1]
    offers = re.findall(
        r'Общая площадь:\s*([\d\s]+)\s*м2\s*Цена за м2/год:\s*от\s*([\d\s]+)\s*₽.*?от\s*([\d.,]+)\s*млн\.\s*₽\s*/\s*в месяц',
        html, re.S)
    phones = sorted(set(re.findall(r'\+7\s?\(?\d{3}\)?[\d\s-]{8,}', html)))
    phone = phones[0] if phones else None
    rows = []
    for area, price_m2, price_mo in offers:
        rows.append({
            'title': title, 'address': address,
            'area': float(area.replace(' ', '')),
            'price': float(price_m2.replace(' ', '')),
            'price_type': '₽/м²/год',
            'price_month': float(price_mo.replace(' ', '').replace(',', '.')) * 1_000_000,
            'url': 'https://sklady-msk.ru' + url, 'phone': phone,
        })
    if not rows and address:  # карточка без предложений — сам комплекс объектом
        rows.append({'title': title, 'address': address, 'url': 'https://sklady-msk.ru' + url, 'phone': phone})
    return rows

def parse():
    urls = set()
    for page in range(1, MAX_PAGES + 1):
        suffix = '' if page == 1 else f'?PAGEN_1={page}'
        try:
            html = fetch(LIST + suffix)
        except Exception as e:
            print('list page', page, 'fail', e)
            break
        found = card_urls(html)
        if not found:
            break
        urls |= set(found)
        time.sleep(0.6)
    print('cards:', len(urls))
    rows = []
    for i, u in enumerate(sorted(urls)):
        try:
            rows.extend(parse_card(u))
        except Exception as e:
            print('card fail', u, repr(e)[:80])
        time.sleep(0.5)
        if i % 50 == 0:
            print('progress', i, 'rows', len(rows))
    return rows

if __name__ == '__main__':
    rows = parse()
    print('parsed rows:', len(rows))
    stats = upsert(rows, 'Склады Москвы')
    print(stats)
