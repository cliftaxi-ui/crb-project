-- S7.2.2: валидатор геометрии GeoJSON + интеграция с БД (PostGIS 3.4)
-- Критерии: OGC-валидация (ST_IsValid), кольца замкнуты (проверка по jsonb,
-- т.к. ST_GeomFromGeoJSON молча замыкает кольца), нет самопересечений,
-- строго 2D (3D отклоняются), нормализация SRID 4326 / MultiPolygon.

BEGIN;

-- 1. Журнал отклонений
CREATE TABLE IF NOT EXISTS geom_invalid_log (
    id         bigserial PRIMARY KEY,
    geom       jsonb,               -- исходный GeoJSON, как подали
    reason     text NOT NULL,       -- причина отклонения (SQLERRM/ST_IsValidReason)
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS geom_invalid_log_created_at_idx
    ON geom_invalid_log (created_at DESC);

-- 2. Таблица целевых зон (полигоны проходят только через валидатор)
CREATE TABLE IF NOT EXISTS geo_zones (
    id         text PRIMARY KEY,
    name       text NOT NULL,
    geojson    jsonb NOT NULL,      -- сырой GeoJSON от клиента
    geom       geometry(MultiPolygon, 4326),  -- нормализованная геометрия (триггер)
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS geo_zones_geom_gist ON geo_zones USING gist (geom);

-- 3. Функция валидации: text GeoJSON -> нормализованная geometry.
CREATE OR REPLACE FUNCTION validate_geojson_polygon(p_geojson text)
RETURNS geometry
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
    j jsonb;
    g geometry;
    geomj jsonb;
    rings jsonb;
    ring  jsonb;
    coords jsonb;
BEGIN
    IF p_geojson IS NULL OR btrim(p_geojson) = '' THEN
        RAISE EXCEPTION 'geojson is empty';
    END IF;

    BEGIN
        j := p_geojson::jsonb;
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'geojson parse error: %', SQLERRM;
    END;

    -- разворачиваем Feature-обёртку
    IF (j->>'type') = 'Feature' THEN
        geomj := j->'geometry';
    ELSE
        geomj := j;
    END IF;

    IF geomj IS NULL OR jsonb_typeof(geomj) <> 'object' THEN
        RAISE EXCEPTION 'geojson parse error: no geometry object';
    END IF;

    IF (geomj->>'type') = 'Polygon' THEN
        rings := jsonb_build_array(geomj->'coordinates');
    ELSIF (geomj->>'type') = 'MultiPolygon' THEN
        rings := geomj->'coordinates';
    ELSE
        RAISE EXCEPTION 'geometry type % is not allowed (Polygon/MultiPolygon only)', geomj->>'type';
    END IF;

    IF rings IS NULL OR jsonb_typeof(rings) <> 'array' THEN
        RAISE EXCEPTION 'geojson parse error: coordinates missing';
    END IF;

    -- замкнутость колец по правилам GeoJSON (>=4 позиции, first == last)
    FOR ring IN SELECT jsonb_array_elements(rings) LOOP
        FOR coords IN SELECT jsonb_array_elements(ring) LOOP
            IF jsonb_array_length(coords) < 4
               OR (coords->0) IS DISTINCT FROM (coords->(jsonb_array_length(coords)-1)) THEN
                RAISE EXCEPTION 'ring is not closed (GeoJSON requires first == last position)';
            END IF;
        END LOOP;
    END LOOP;

    BEGIN
        g := ST_GeomFromGeoJSON(geomj::text);
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'geojson parse error: %', SQLERRM;
    END;

    IF ST_CoordDim(g) > 2 THEN
        RAISE EXCEPTION '3D coordinates are not allowed (CoordDim=%)', ST_CoordDim(g);
    END IF;

    IF NOT ST_IsValid(g) THEN
        RAISE EXCEPTION 'geometry is not OGC-valid: %', ST_IsValidReason(g);
    END IF;

    RETURN ST_Multi(ST_Force2D(ST_SetSRID(g, 4326)));
END;
$$;

-- 4. Триггер: валидация на входе, отклонённые — в журнал, строка не пишется
CREATE OR REPLACE FUNCTION trg_geo_zones_validate()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    norm geometry;
BEGIN
    BEGIN
        norm := validate_geojson_polygon(NEW.geojson::text);
    EXCEPTION WHEN OTHERS THEN
        INSERT INTO geom_invalid_log (geom, reason)
        VALUES (NEW.geojson, SQLERRM);
        RAISE NOTICE 'geo_zones: rejected %: %', NEW.name, SQLERRM;
        RETURN NULL;  -- отклонить запись, журнал сохранится
    END;
    NEW.geom       := norm;
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS geo_zones_validate ON geo_zones;
CREATE TRIGGER geo_zones_validate
    BEFORE INSERT OR UPDATE ON geo_zones
    FOR EACH ROW EXECUTE FUNCTION trg_geo_zones_validate();

COMMIT;
