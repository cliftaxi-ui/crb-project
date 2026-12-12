#!/usr/bin/env python3
"""Изолированное тестовое восстановление последнего снапшота + сверка 100 случайных объектов."""
import glob, gzip, json, subprocess, time, hashlib, psycopg2

t0 = time.time()
snap = sorted(glob.glob('/opt/crb/backups/snapshots/*'))[-1]
subprocess.run(['sudo','-u','postgres','psql','-d','postgres','-c','DROP DATABASE IF EXISTS crb_db_restore_test;'], check=True)
subprocess.run(['sudo','-u','postgres','psql','-d','postgres','-c','CREATE DATABASE crb_db_restore_test TEMPLATE template0;'], check=True)
subprocess.run(['sudo','-u','postgres','psql','-d','postgres','-c','CREATE EXTENSION IF NOT EXISTS postgis;'], check=True)
subprocess.run(['sudo','-u','postgres','psql','-d','postgres','-c','CREATE EXTENSION IF NOT EXISTS postgis_topology;'], check=True)
# postgis в restore_test нужен до восстановления дампа
subprocess.run(['sudo','-u','postgres','psql','-d','crb_db_restore_test','-c','CREATE EXTENSION IF NOT EXISTS postgis;'], check=True)
with gzip.open(f'{snap}/crb_db.sql.gz','rb') as f:
    subprocess.run(['sudo','-u','postgres','psql','-d','crb_db_restore_test','-v','ON_ERROR_STOP=1','-q'], stdin=f, check=True)

def sample(db):
    c = psycopg2.connect(dbname=db, user='crb_user', password='CrB_80T0frlElfS2D4fL_bcJxfvq', host='127.0.0.1')
    cur = c.cursor()
    cur.execute("SELECT id, md5(concat_ws('|', id, title, area::text, price::text, coalesce(location,''), coalesce(status::text,''), images::text)) FROM properties ORDER BY md5(id) LIMIT 100")
    rows = dict(cur.fetchall())
    cur.execute('SELECT count(*) FROM properties')
    total = cur.fetchone()[0]
    c.close()
    return rows, total

prod, prod_total = sample('crb_db')
rest, rest_total = sample('crb_db_restore_test')
match = sum(1 for k, v in prod.items() if rest.get(k) == v)
rto = round(time.time() - t0, 2)
subprocess.run(['sudo','-u','postgres','psql','-d','postgres','-c','DROP DATABASE IF EXISTS crb_db_restore_test;'], check=True)
report = {'snapshot': snap, 'rto_seconds': rto, 'sample_size': len(prod), 'checksum_matches': match,
          'prod_total': prod_total, 'restored_total': rest_total, 'status': 'OK' if match == 100 and prod_total == rest_total else 'FAIL'}
open('/opt/crb/program85/restore_test_report.json','w').write(json.dumps(report, indent=2, ensure_ascii=False))
print(json.dumps(report, ensure_ascii=False))
raise SystemExit(0 if report['status']=='OK' else 1)
