#!/usr/bin/env python3
"""URL baseline: sitemap + ключевые страницы. Лимит 200 URL, без бесконечных фильтр-URL."""
import urllib.request, urllib.parse, xml.etree.ElementTree as ET, re, json, hashlib, csv, time
from html.parser import HTMLParser

UA = 'CRB-BaselineBot/1.0'
class Meta(HTMLParser):
    def __init__(self):
        super().__init__(); self.title=''; self.in_title=False; self.h1=''; self.in_h1=False; self.canon=''
    def handle_starttag(self, tag, attrs):
        d=dict(attrs)
        if tag=='title': self.in_title=True
        if tag=='h1': self.in_h1=True
        if tag=='link' and d.get('rel')=='canonical': self.canon=d.get('href','')
    def handle_endtag(self, tag):
        if tag=='title': self.in_title=False
        if tag=='h1': self.in_h1=False
    def handle_data(self, data):
        if self.in_title: self.title += data
        if self.in_h1: self.h1 += data

urls = set()
try:
    xml = urllib.request.urlopen(urllib.request.Request('https://vip-makler.online/sitemap.xml', headers={'User-Agent':UA}), timeout=20).read()
    for loc in re.findall(rb'<loc>(.*?)</loc>', xml):
        u = loc.decode().strip()
        if 'vip-makler.online' in u and '?' not in u: urls.add(u)
except Exception as e:
    print('sitemap err', e)
urls |= {'https://vip-makler.online/','https://vip-makler.online/catalog','https://vip-makler.online/catalog-pro',
         'https://vip-makler.online/map','https://vip-makler.online/lk','https://vip-makler.online/nonexistent-test-404'}
urls = sorted(urls)[:200]

rows = []
for u in urls:
    try:
        r = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent':UA}), timeout=15)
        body = r.read()
        p = Meta(); p.feed(body.decode('utf-8','replace'))
        rows.append({'url':u,'status':r.status,'final_url':r.geturl(),'canonical':p.canon,
                     'title':p.title.strip()[:120],'h1':p.h1.strip()[:120],
                     'sha256':hashlib.sha256(body).hexdigest()[:16],'bytes':len(body)})
    except urllib.error.HTTPError as e:
        rows.append({'url':u,'status':e.code,'final_url':u,'canonical':'','title':'','h1':'','sha256':'','bytes':0})
    except Exception as e:
        rows.append({'url':u,'status':str(type(e).__name__),'final_url':u,'canonical':'','title':'','h1':'','sha256':'','bytes':0})
    time.sleep(0.15)

with open('/opt/crb/program85/baseline_urls.csv','w',newline='',encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
from collections import Counter
print('baseline URLs:', len(rows), dict(Counter(r['status'] for r in rows)))
