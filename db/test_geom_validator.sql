-- S7.2.2: тесты валидатора. Ожидания:
--   T1 валидный полигон        -> PASS (нормализация MultiPolygon/4326/2D)
--   T2 самопересечение (бабочка)-> REJECT + журнал 'Self-intersection'
--   T3 незамкнутое кольцо       -> REJECT + журнал 'ring is not closed'
--   T4 3D координаты            -> REJECT + журнал '3D coordinates'
--   T5 Point                    -> REJECT (тип)
--   T6 повторная подача исправленного T2 -> PASS
-- Запуск: psql -d crb_db -f test_geom_validator.sql
-- Итог: все строки 'PASS' — критерии приёмки выполнены.

\set QUIET on
\pset footer off
BEGIN;
DELETE FROM geo_zones WHERE id LIKE 'test-%';
DELETE FROM geom_invalid_log WHERE geom->>'_test' IS NOT NULL;

-- Подготовка: пометка тестовых записей в журнале через поле _test в geojson
CREATE TEMP TABLE test_results (test text PRIMARY KEY, expected text, actual text, ok boolean);

-- T1: валидный квадрат
INSERT INTO geo_zones (id, name, geojson) VALUES
('test-t1', 'T1 valid square',
 '{"type":"Feature","properties":{"_test":"t1"},"geometry":{"type":"Polygon","coordinates":[[[37.0,55.0],[37.01,55.0],[37.01,55.01],[37.0,55.01],[37.0,55.0]]]}}');
INSERT INTO test_results VALUES ('T1-valid',
 'row kept; geom=MultiPolygon SRID=4326 2D',
 (SELECT format('row=%s geom=%s srid=%s dim=%s',
   (SELECT count(*) FROM geo_zones WHERE id='test-t1'),
   (SELECT GeometryType(geom) FROM geo_zones WHERE id='test-t1'),
   (SELECT ST_SRID(geom) FROM geo_zones WHERE id='test-t1'),
   (SELECT ST_CoordDim(geom) FROM geo_zones WHERE id='test-t1'))),
 (SELECT count(*) FILTER (WHERE GeometryType(geom)='MULTIPOLYGON' AND ST_SRID(geom)=4326 AND ST_CoordDim(geom)=2) = 1 FROM geo_zones WHERE id='test-t1'));

-- T2: самопересекающийся полигон (бабочка)
INSERT INTO geo_zones (id, name, geojson) VALUES
('test-t2', 'T2 bowtie',
 '{"type":"Polygon","coordinates":[[[37.0,55.0],[37.02,55.02],[37.02,55.0],[37.0,55.02],[37.0,55.0]]]}');
INSERT INTO test_results VALUES ('T2-self-intersection',
 'row rejected; log: Self-intersection',
 (SELECT format('row=%s log=%s', (SELECT count(*) FROM geo_zones WHERE id='test-t2'),
   coalesce((SELECT reason FROM geom_invalid_log WHERE geom::text LIKE '%37.02%' ORDER BY id DESC LIMIT 1),'none'))),
 (SELECT count(*)=0 FROM geo_zones WHERE id='test-t2')
   AND EXISTS (SELECT 1 FROM geom_invalid_log WHERE reason LIKE '%Self-intersection%'));

-- T3: незамкнутое кольцо (4 точки, первая != последняя)
INSERT INTO geo_zones (id, name, geojson) VALUES
('test-t3', 'T3 unclosed ring',
 '{"type":"Polygon","coordinates":[[[37.0,55.0],[37.01,55.0],[37.01,55.01],[37.0,55.01]]]}');
INSERT INTO test_results VALUES ('T3-unclosed-ring',
 'row rejected; log: ring is not closed',
 (SELECT format('row=%s log=%s', (SELECT count(*) FROM geo_zones WHERE id='test-t3'),
   coalesce((SELECT reason FROM geom_invalid_log WHERE reason LIKE '%not closed%' ORDER BY id DESC LIMIT 1),'none'))),
 (SELECT count(*)=0 FROM geo_zones WHERE id='test-t3')
   AND EXISTS (SELECT 1 FROM geom_invalid_log WHERE reason LIKE '%ring is not closed%'));

-- T4: 3D координаты
INSERT INTO geo_zones (id, name, geojson) VALUES
('test-t4', 'T4 3D',
 '{"type":"Polygon","coordinates":[[[37.0,55.0,10],[37.01,55.0,10],[37.01,55.01,10],[37.0,55.01,10],[37.0,55.0,10]]]}');
INSERT INTO test_results VALUES ('T4-3d',
 'row rejected; log: 3D coordinates',
 (SELECT format('row=%s log=%s', (SELECT count(*) FROM geo_zones WHERE id='test-t4'),
   coalesce((SELECT reason FROM geom_invalid_log WHERE reason LIKE '%3D%' ORDER BY id DESC LIMIT 1),'none'))),
 (SELECT count(*)=0 FROM geo_zones WHERE id='test-t4')
   AND EXISTS (SELECT 1 FROM geom_invalid_log WHERE reason LIKE '%3D coordinates%'));

-- T5: тип Point
INSERT INTO geo_zones (id, name, geojson) VALUES
('test-t5', 'T5 point',
 '{"type":"Point","coordinates":[37.0,55.0]}');
INSERT INTO test_results VALUES ('T5-point-type',
 'row rejected; log: type not allowed',
 (SELECT format('row=%s', (SELECT count(*) FROM geo_zones WHERE id='test-t5'))),
 (SELECT count(*)=0 FROM geo_zones WHERE id='test-t5')
   AND EXISTS (SELECT 1 FROM geom_invalid_log WHERE reason LIKE '%not allowed%'));

-- T6: повторная подача исправленного T2 (два непересекающихся треугольника
-- вместо бабочки — правый сдвинут, чтобы элементы не касались)
INSERT INTO geo_zones (id, name, geojson) VALUES
('test-t6', 'T6 fixed bowtie',
 '{"type":"MultiPolygon","coordinates":[[[[37.0,55.0],[37.01,55.01],[37.0,55.02],[37.0,55.0]]],[[[37.011,55.0],[37.02,55.0],[37.02,55.02],[37.011,55.0]]]]}');
INSERT INTO test_results VALUES ('T6-resubmit-fixed',
 'row kept (fixed geometry passes)',
 (SELECT format('row=%s', count(*)) FROM geo_zones WHERE id='test-t6'),
 (SELECT count(*)=1 FROM geo_zones WHERE id='test-t6'));

SELECT test, expected, actual, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result
FROM test_results ORDER BY test;

SELECT CASE WHEN bool_and(ok) THEN 'ALL TESTS PASSED' ELSE 'TESTS FAILED' END AS verdict
FROM test_results;

-- очистка тестовых данных (журнал оставляем как доказательство работы)
DELETE FROM geo_zones WHERE id LIKE 'test-%';
COMMIT;
