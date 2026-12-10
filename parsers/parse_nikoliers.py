"""Nikoliers: 231 предложение на странице каталога, текст полностью в статике."""
import re
import sys
sys.path.insert(0, '/opt/crb/app/parsers')
from parser_common import fetch, upsert

URL = 'https://nikoliers.ru/skladskie-komplesy/'

def clean(t):
    t = t.replace('&quot;', '"').replace('&laquo;', '«').replace('&raquo;', '»').replace('&mdash;', '—').replace('&amp;', '&')
    return re.sub(r'\s+', ' ', t).strip()

def parse():
    html = fetch(URL)
    txt = re.sub(r'<script.*?</script>|<style.*?</style>', ' ', html, flags=re.S)
    txt = clean(re.sub(r'<[^>]+>', ' ', txt))
    # карточка: «Склад, 220 000 м² Аренда НАЗВАНИЕ ... адрес ... Узнать подробнее»
    pat = re.compile(
        r'(?:Склад|Помещение),\s*([\d\s]+)\s*м²\s*Аренда\s+(.+?)\s+Узнать подробнее', re.S)
    rows = []
    for m in pat.finditer(txt):
        area = float(m.group(1).replace(' ', ''))
        body = m.group(2)
        # Название: от начала до повторения «Склад, N м²»
        m2 = re.match(r'(.+?),\s*[\d\s]+\s*м²', body)
        title = clean(m2.group(1)) if m2 else clean(body[:80])
        # адрес: после «температурный режим ...» до конца
        addr = ''
        ma = re.search(r'температурный режим\s+(.+)$', body)
        if ma:
            addr = clean(ma.group(1))
            addr = re.sub(r'^(Сухой|Мультитемпературный)[,\s]*', '', addr).strip(' ,')
        desc = clean(body[:400])
        rows.append({'title': title, 'address': addr, 'area': area,
                     'description': desc, 'url': URL, 'price_type': 'аренда'})
    phones = sorted(set(re.findall(r'\+7\s?\(?\d{3}\)?[\d\s-]{8,}', txt)))
    phone = phones[0] if phones else None
    for r in rows:
        r['phone'] = phone
    return rows

if __name__ == '__main__':
    rows = parse()
    print('parsed:', len(rows))
    for r in rows[:3]:
        print(r['title'][:60], '|', r['address'][:60], '|', r['area'])
    stats = upsert(rows, 'Nikoliers')
    print(stats)
