#!/usr/bin/env python3
"""P17: RUM p75 + заявки + алерты в Telegram при сбоях + еженедельный отчёт."""
import json, math, os, subprocess, urllib.request
from datetime import datetime, timezone

def percentile(vals, p):
    if not vals: return None
    s = sorted(vals)
    return round(s[max(0, math.ceil(p * len(s)) - 1)], 3)

def send_tg(text):
    # Отправляет алерт дежурному через существующий бот ЦРБ (токен из .env findii)
    token, chat = None, None
    for env_path in ('/opt/crb/app/frontend-next/.env.local', '/opt/findii/.env'):
        if not os.path.exists(env_path): continue
        for line in open(env_path):
            if line.startswith('TELEGRAM_BOT_TOKEN='): token = line.split('=',1)[1].strip().strip('"\'')
            if line.startswith('TELEGRAM_CHAT_ID='): chat = line.split('=',1)[1].strip().strip('"\'')
    if not token or not chat: return False
    body = json.dumps({'chat_id': chat, 'text': text}).encode()
    req = urllib.request.Request(f'https://api.telegram.org/bot{token}/sendMessage', data=body, headers={'Content-Type':'application/json'})
    try:
        urllib.request.urlopen(req, timeout=10).read()
        return True
    except Exception:
        return False

vitals = {'LCP': [], 'INP': [], 'CLS': [], 'TTFB': []}
path = '/opt/crb/program85/rum/vitals.jsonl'
if os.path.exists(path):
    for line in open(path, encoding='utf-8', errors='replace'):
        try:
            e = json.loads(line)
            if e.get('name') in vitals: vitals[e['name']].append(float(e['value']))
        except Exception: pass

p75 = {k: percentile(v, 0.75) for k, v in vitals.items()}
leads_24h = int(subprocess.run(['sudo','-u','postgres','psql','-d','crb_db','-t','-A','-c',
    "SELECT COUNT(*) FROM leads WHERE created_at > now() - interval '24 hours';"], capture_output=True, text=True).stdout.strip() or 0)
ready = subprocess.run(['curl','-s','-m','5','http://127.0.0.1:3001/readyz'], capture_output=True, text=True).stdout
reg_path = '/opt/crb/program85/regression_v4_report.json'
reg = json.load(open(reg_path)) if os.path.exists(reg_path) else {}

cwv_pass = (p75['LCP'] is not None and p75['LCP'] <= 2500) and (p75['INP'] is None or p75['INP'] <= 200) and (p75['CLS'] is None or p75['CLS'] <= 0.1)
alerts = []
if 'ready' not in ready: alerts.append('БД недоступна (readyz != ready)')
if not cwv_pass and sum(len(v) for v in vitals.values()) >= 10: alerts.append(f'CWV p75 вне бюджета: {p75}')
if reg and reg.get('smoke_passed', 0) < reg.get('smoke_total', 1): alerts.append(f"Регрессия: {reg.get('smoke_passed')}/{reg.get('smoke_total')}")

report = {
    'date': datetime.now(timezone.utc).isoformat(),
    'samples': {k: len(v) for k, v in vitals.items()},
    'p75': p75, 'cwv_pass': cwv_pass, 'leads_24h': leads_24h, 'alerts': alerts,
}
with open('/opt/crb/program85/monitor_history.jsonl', 'a', encoding='utf-8') as f:
    f.write(json.dumps(report, ensure_ascii=False) + '\n')
if alerts:
    send_tg('⚠️ ЦРБ мониторинг: ' + '; '.join(alerts))
print(json.dumps(report, ensure_ascii=False))
