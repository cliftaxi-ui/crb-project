#!/usr/bin/env python3
"""P17-01/02: ежедневная сводка RUM Web Vitals (p75) и заявок за 24 часа."""
import json, math, os, subprocess
from datetime import datetime, timezone

def percentile(vals, p):
    if not vals: return None
    s = sorted(vals)
    return round(s[max(0, math.ceil(p * len(s)) - 1)], 3)

vitals = {'LCP': [], 'INP': [], 'CLS': [], 'TTFB': []}
path = '/opt/crb/program85/rum/vitals.jsonl'
if os.path.exists(path):
    for line in open(path, encoding='utf-8', errors='replace'):
        try:
            e = json.loads(line)
            if e.get('name') in vitals: vitals[e['name']].append(float(e['value']))
        except Exception: pass

p75 = {k: percentile(v, 0.75) for k, v in vitals.items()}
leads_24h = subprocess.run(
    ['sudo','-u','postgres','psql','-d','crb_db','-t','-A','-c',
     "SELECT COUNT(*) FROM leads WHERE created_at > now() - interval '24 hours';"],
    capture_output=True, text=True).stdout.strip()
report = {
    'date': datetime.now(timezone.utc).isoformat(),
    'samples': {k: len(v) for k, v in vitals.items()},
    'p75': p75,
    'cwv_pass': (p75['LCP'] is not None and p75['LCP'] <= 2500) and (p75['INP'] is None or p75['INP'] <= 200) and (p75['CLS'] is None or p75['CLS'] <= 0.1),
    'leads_24h': int(leads_24h or 0),
}
out = '/opt/crb/program85/monitor_history.jsonl'
with open(out, 'a', encoding='utf-8') as f:
    f.write(json.dumps(report, ensure_ascii=False) + '\n')
print(json.dumps(report, ensure_ascii=False))
