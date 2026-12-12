import json, re, unittest, uuid
from datetime import datetime, timezone

SCHEMA = json.load(open('event_schema.json'))

def validate(ev):
    if not isinstance(ev, dict): raise ValueError('object required')
    if set(ev) - set(SCHEMA['properties']): raise ValueError('additionalProperties')
    for r in SCHEMA['required']:
        if r not in ev: raise ValueError(f'missing {r}')
    if ev['event'] not in SCHEMA['properties']['event']['enum']: raise ValueError('bad event')
    if not re.match(r'^/', ev['route']) or '?' in ev['route']: raise ValueError('bad route')
    if not re.match(r'^[a-zA-Z0-9-]{8,64}$', ev['correlation_id']): raise ValueError('bad cid')
    p = ev['params']
    if set(p) - set(SCHEMA['properties']['params']['properties']): raise ValueError('bad param key')
    for k, v in p.items():
        if isinstance(v, str) and re.search(r'(\+?7|8)[\d\s()-]{10,}|@', v): raise ValueError('PII detected')

class EventSchemaTest(unittest.TestCase):
    def base(self):
        return {'event':'lead_success','occurred_at':datetime.now(timezone.utc).isoformat(),
                'route':'/catalog','release':'r1','correlation_id':str(uuid.uuid4()),
                'params':{'lead_id':'lead-123','object_id':'251'}}
    def test_valid_lead_success(self): validate(self.base())
    def test_rejects_phone(self):
        ev = self.base(); ev['params']['lead_id'] = '+7 903 538-20-24'
        with self.assertRaises(ValueError): validate(ev)
    def test_rejects_email_key(self):
        ev = self.base(); ev['params']['email'] = 'a@b.ru'
        with self.assertRaises(ValueError): validate(ev)
    def test_rejects_unknown_event(self):
        ev = self.base(); ev['event'] = 'button_click'
        with self.assertRaises(ValueError): validate(ev)
    def test_rejects_query_in_route(self):
        ev = self.base(); ev['route'] = '/catalog?phone=79035382024'
        with self.assertRaises(ValueError): validate(ev)

if __name__ == '__main__': unittest.main()
