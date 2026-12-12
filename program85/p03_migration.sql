-- P03: версионирование, полнота данных, даты проверки, контроль аномалий (expand-only)
BEGIN;

ALTER TABLE properties ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS verification_method text;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS next_review_at timestamptz;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS responsible_user text;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS completeness_score int;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS rights_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE properties DROP CONSTRAINT IF EXISTS chk_properties_nonneg;
ALTER TABLE properties ADD CONSTRAINT chk_properties_nonneg CHECK (area >= 0 AND price >= 0) NOT VALID;
ALTER TABLE properties VALIDATE CONSTRAINT chk_properties_nonneg;

-- P03-03: история изменений объекта
CREATE TABLE IF NOT EXISTS property_versions (
    id bigserial PRIMARY KEY,
    property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    actor text,
    source text NOT NULL DEFAULT 'db',
    diff jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS property_versions_prop_idx ON property_versions(property_id, id DESC);

CREATE OR REPLACE FUNCTION trg_property_version()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    d jsonb := '{}'::jsonb;
BEGIN
    IF OLD.price IS DISTINCT FROM NEW.price THEN d := d || jsonb_build_object('price', jsonb_build_array(OLD.price, NEW.price)); END IF;
    IF OLD.area IS DISTINCT FROM NEW.area THEN d := d || jsonb_build_object('area', jsonb_build_array(OLD.area, NEW.area)); END IF;
    IF OLD.status IS DISTINCT FROM NEW.status THEN d := d || jsonb_build_object('status', jsonb_build_array(OLD.status::text, NEW.status::text)); END IF;
    IF OLD.description IS DISTINCT FROM NEW.description THEN d := d || jsonb_build_object('description', jsonb_build_array(left(OLD.description,200), left(NEW.description,200))); END IF;
    IF OLD.images IS DISTINCT FROM NEW.images THEN d := d || jsonb_build_object('images_count', jsonb_build_array(jsonb_array_length(OLD.images), jsonb_array_length(NEW.images))); END IF;
    IF d = '{}'::jsonb THEN RETURN NEW; END IF;  -- идемпотентность: пустой diff не версионируем
    INSERT INTO property_versions (property_id, actor, source, diff)
    VALUES (NEW.id, current_user, coalesce(NEW.verification_method, 'db'), d);
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS property_version ON properties;
CREATE TRIGGER property_version AFTER UPDATE ON properties
    FOR EACH ROW EXECUTE FUNCTION trg_property_version();

-- P03-04: профиль полноты данных (0..100)
CREATE OR REPLACE FUNCTION calc_completeness(p properties)
RETURNS int LANGUAGE sql IMMUTABLE AS $$
    SELECT LEAST(100,
        (CASE WHEN coalesce(p.title,'') <> '' THEN 15 ELSE 0 END) +
        (CASE WHEN coalesce(p.location,'') <> '' THEN 15 ELSE 0 END) +
        (CASE WHEN p.area > 0 THEN 15 ELSE 0 END) +
        (CASE WHEN p.price > 0 THEN 15 ELSE 0 END) +
        (CASE WHEN jsonb_array_length(p.images) >= 1 AND p.images::text NOT LIKE '%placeholders%' THEN 10 ELSE 0 END) +
        (CASE WHEN jsonb_array_length(p.images) >= 5 THEN 5 ELSE 0 END) +
        (CASE WHEN p.lat IS NOT NULL AND p.lon IS NOT NULL THEN 10 ELSE 0 END) +
        (CASE WHEN length(coalesce(p.description,'')) >= 100 THEN 10 ELSE 0 END) +
        (CASE WHEN coalesce(p.metro_station,'') <> '' OR p.highway IS NOT NULL THEN 5 ELSE 0 END)
    );
$$;
UPDATE properties SET completeness_score = calc_completeness(properties) WHERE completeness_score IS NULL;

-- P03-10: очередь проверки просроченных объектов
CREATE OR REPLACE VIEW verification_due_queue AS
SELECT id, title, status, verified_at, next_review_at, completeness_score,
       CASE WHEN verified_at IS NULL THEN 'never_verified'
            WHEN next_review_at < now() THEN 'expired'
            ELSE 'ok' END AS review_state
FROM properties
WHERE status IN ('Рекламируется','Проверяется','В работе')
  AND (verified_at IS NULL OR next_review_at < now());

COMMIT;
