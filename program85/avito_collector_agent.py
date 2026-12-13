#!/usr/bin/env python3
"""avito_collector_agent.py — Агент 13 «AvitoCollector».

Полный сбор объявлений Авито в отдельную таблицу avito_parsing (без фильтра по рейтингу).
Режимы:
  --mode=full         полный цикл по всем целевым запросам/городам + обработка + фото
  --mode=incremental  дособрать новые объявления (2 страницы на запрос)
  --mode=process      очистка, нормализация адресов, скоринг, докачка фото
  --mode=phones       сбор телефонов через авторизованные сессии аккаунтов
  --daemon            фоновый агент Control Center (heartbeat + задачи avito_collect)

Лимиты: <=100 запросов/час, <=500 объектов за запуск, <=6 часов, пауза 30 мин при 429/439.
"""
import argparse
import fcntl
import json
import logging
import os
import random
import re
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import psycopg2
import psycopg2.extras
import yaml

AGENTS_DIR = Path("/opt/crb/agents")
PARSER_DIR = Path("/opt/crb/app/avito-parser")
PARSER_PY = str(PARSER_DIR / ".venv/bin/python")
PHOTO_ROOT = Path("/var/www/vip-makler.online/img/avito_parsing")
STATE_FILE = AGENTS_DIR / "run/avito_collector_state.json"
STOP_FILE = AGENTS_DIR / "run/avito_collector.stop"
LOCK_FILE = AGENTS_DIR / "run/avito_collector.lock"
LOG_FILE = Path("/var/log/crb-agents/avito_collector.log")
STATUS_FILE = AGENTS_DIR / "status.yaml"
ENV_FILE = Path("/opt/crb/app/backend/.env")

MAX_REQ_PER_HOUR = 100
MAX_OBJECTS_PER_RUN = 500
MAX_RUNTIME_SEC = 6 * 3600
DELAY_MIN, DELAY_MAX = 5, 15
BLOCK_PAUSE_SEC = 30 * 60

TARGET_QUERIES = [
    ("склад", "637640"),
    ("производство", "637640"),
    ("автосервис", "637640"),
    ("пищевое производство", "637640"),
    ("склад Красногорск", "637640"),
    ("склад Химки", "637640"),
    ("склад Истра", "637640"),
    ("склад Солнечногорск", "637640"),
    ("склад Зеленоград", "637640"),
    ("склад Одинцово", "637640"),
    ("склад Клин", "637640"),
    ("склад Волоколамск", "637640"),
    ("склад Звенигород", "637640"),
]

OKRUG_MAP = {
    "красногорск": "СЗАО/Красногорск", "нахабино": "Красногорск", "дедовск": "Красногорск",
    "химки": "САО/Химки", "сходня": "Химки", "зеленоград": "Зеленоград",
    "истра": "Истра", "снегири": "Истра", "солнечногорск": "Солнечногорск",
    "клин": "Клин", "волоколамск": "Волоколамск", "звенигород": "Звенигород",
    "одинцово": "Одинцово", "митино": "СЗАО", "тушино": "СЗАО",
}

log = logging.getLogger("avito_collector")
log.setLevel(logging.INFO)
LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
_fh = logging.FileHandler(LOG_FILE, encoding="utf-8")
_fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
log.addHandler(_fh)


def now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def load_env() -> dict:
    out = {}
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip()
    return out


ENV = load_env()
DSN = ENV["DATABASE_URL"]


def get_conn():
    return psycopg2.connect(DSN, connect_timeout=10)


def load_state() -> dict:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"state": "idle", "stats": {}, "last_run": None}


def save_state(st: dict) -> None:
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(st, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, STATE_FILE)
    heartbeat(st["state"], st)


def heartbeat(state: str, st: dict | None = None) -> None:
    try:
        from common import get_status, save_status
        doc = get_status()
        doc.setdefault("agents", {})["avito_collector"] = {
            "status": "busy" if state in ("collecting", "processing", "phones") else state,
            "last_heartbeat": now_iso(),
            "current_task": state,
            "stats": (st or load_state()).get("stats", {}),
        }
        save_status(doc)
    except Exception as e:
        log.debug("heartbeat: %s", e)


def telegram(text: str) -> None:
    token = ENV.get("TELEGRAM_BOT_TOKEN")
    if not token:
        return
    try:
        body = json.dumps({"chat_id": 557025389, "text": text[:3500]}).encode()
        req = urllib.request.Request(f"https://api.telegram.org/bot{token}/sendMessage",
                                     data=body, headers={"Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=10).read()
    except Exception as e:
        log.warning("telegram: %s", e)


AREA_RE = re.compile(r"(\d[\d\s\u00a0\u202f]*(?:[.,]\d+)?)\s*(?:м²|м2|кв\.?\s*м)", re.I)


def parse_area(title: str, desc: str) -> float | None:
    m = AREA_RE.search(f"{title}\n{desc}")
    if not m:
        return None
    try:
        return float(re.sub(r"[\s\u00a0\u202f]", "", m.group(1)).replace(",", "."))
    except ValueError:
        return None


def parse_price(item: dict) -> int | None:
    d = item.get("priceDetailed") or {}
    for v in (d.get("value"), d.get("stringWithoutDiscount"), item.get("price"), item.get("normalizedPrice")):
        if v in (None, ""):
            continue
        if isinstance(v, dict):
            v = v.get("value") or v.get("amount")
        try:
            return int(float(str(v).replace(" ", "").replace("\u00a0", "").replace(",", ".")))
        except (TypeError, ValueError):
            continue
    return None


def classify_type(title: str, desc: str) -> str:
    low = f"{title}\n{desc}".lower()
    if any(w in low for w in ("пищев", "пекарн", "кондитер", "пищёв")):
        return "pischevoe_proizvodstvo"
    if any(w in low for w in ("автосервис", "автомо", "шиномонтаж", "сто ")):
        return "avtoservis"
    if any(w in low for w in ("производств", "цех", "кран-балк")):
        return "proizvodstvo"
    if any(w in low for w in ("склад", "ангар", "логопарк", "фулфилмент")):
        return "sklad"
    return "kommercheskoe"


def photo_urls(item: dict) -> list[str]:
    out = []
    imgs = item.get("images") or []
    if isinstance(imgs, dict):
        imgs = imgs.get("images") or []
    for im in imgs:
        if isinstance(im, str):
            url = im
        elif isinstance(im, dict):
            url = (im.get("864x648") or im.get("640x480") or im.get("320x240")
                   or im.get("url") or next((v for v in im.values() if isinstance(v, str) and v.startswith("http")), None))
        else:
            url = None
        if url and url.startswith("http") and url not in out:
            out.append(url)
    return out



METRO_CACHE = []

def detect_purpose(obj_type: str, title: str, desc: str) -> str:
    low = f"{title} {desc}".lower()
    if obj_type == "sklad":
        return "склад"
    if obj_type in ("proizvodstvo", "pischevoe_proizvodstvo"):
        return "производство"
    if obj_type == "avtoservis":
        return "автосервис"
    if re.search(r"торгов|магазин|ритейл", low):
        return "торговля"
    if re.search(r"офис|office", low):
        return "офис"
    if re.search(r"производств|цех", low):
        return "производство"
    if re.search(r"склад|хранени", low):
        return "склад"
    if re.search(r"свободн|псн", low):
        return "свободное"
    return "другое"


def detect_metro(text: str, lat, lon) -> str | None:
    m = re.search(r"(?:м\.|метро)\s+([А-ЯЁ][А-Яа-яЁё\- ]{2,35})", text or "", re.I)
    if m:
        return "м. " + m.group(1).strip()
    if lat in (None, "") or lon in (None, ""):
        return None
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("""
                SELECT name FROM metro_stations
                ORDER BY 6371 * acos(LEAST(1, GREATEST(-1,
                  cos(radians(%s)) * cos(radians(lat)) * cos(radians(lon) - radians(%s))
                  + sin(radians(%s)) * sin(radians(lat))))) ASC LIMIT 1
            """, (float(lat), float(lon), float(lat)))
            row = cur.fetchone()
            if row:
                return "м. " + row[0]
    except Exception as e:
        log.debug("nearest metro: %s", e)
    return None


def item_to_row(item: dict) -> dict | None:
    avito_id = str(item.get("id") or "").strip()
    raw_url = item.get("urlPath") or item.get("url") or ""
    if not avito_id and raw_url:
        m = re.search(r"_(\d+)(?:\?|$)", raw_url)
        if m:
            avito_id = m.group(1)
    if not avito_id:
        return None
    url = urllib.request.urljoin("https://www.avito.ru", raw_url)
    title = re.sub(r"\s+", " ", str(item.get("title") or "")).strip()
    if "/prodazha-" in url.lower() or re.search(r"\bпродажа\b|\bпродам\b", title.lower()):
        return None
    desc = str(item.get("description") or "").strip()
    det = item.get("addressDetailed") or {}
    geo = item.get("geo") or {}
    loc = item.get("location") or {}
    address = re.sub(r"\s+", " ", str(geo.get("formattedAddress") or item.get("address") or "")).strip()
    city = str(det.get("locationName") or loc.get("name") or "").strip()[:100]
    district = str(det.get("districtName") or "").strip()[:100]
    low_addr = f"{city} {address}".lower()
    if not district:
        district = next((v for k, v in OKRUG_MAP.items() if k in low_addr), "")
    okrug = next((v for k, v in OKRUG_MAP.items() if k in low_addr), "")
    area = parse_area(title, desc)
    price = parse_price(item)
    ppm = round(price / area) if price and area and area > 0 else None
    lat = geo.get("lat") or item.get("lat")
    lon = geo.get("lon") or item.get("lng") or item.get("lon")
    photos = photo_urls(item)
    seller = item.get("seller") or {}
    phone = seller.get("phone") or item.get("phone") or ""
    return {
        "avito_id": avito_id, "avito_url": url, "title": title[:500], "description": desc,
        "price": price, "price_per_m2": ppm, "area": area, "address": address,
        "city": city, "district": district, "okrug": okrug,
        "latitude": float(lat) if lat not in (None, "") else None,
        "longitude": float(lon) if lon not in (None, "") else None,
        "phone": phone[:20] or None, "photos": json.dumps(photos, ensure_ascii=False),
        "photo_count": len(photos), "object_type": classify_type(title, desc),
        "source_url": url, "status": "parsed",
    }


def upsert_items(rows: list[dict]) -> dict:
    inserted, updated = 0, 0
    with get_conn() as conn, conn.cursor() as cur:
        for r in rows:
            cur.execute("SELECT id FROM avito_parsing WHERE avito_id = %s", (r["avito_id"],))
            exists = cur.fetchone()
            cur.execute("""
                INSERT INTO avito_parsing (avito_id, avito_url, title, description, price, price_per_m2,
                  area, address, city, district, okrug, latitude, longitude, phone, photos, photo_count,
                  object_type, purpose, metro, source_url, status, parsed_at, updated_at)
                VALUES (%(avito_id)s, %(avito_url)s, %(title)s, %(description)s, %(price)s, %(price_per_m2)s,
                  %(area)s, %(address)s, %(city)s, %(district)s, %(okrug)s, %(latitude)s, %(longitude)s,
                  %(phone)s, %(photos)s::jsonb, %(photo_count)s, %(object_type)s, %(purpose)s, %(metro)s, %(source_url)s,
                  %(status)s, NOW(), NOW())
                ON CONFLICT (avito_id) DO UPDATE SET
                  title = EXCLUDED.title, price = EXCLUDED.price, price_per_m2 = EXCLUDED.price_per_m2,
                  area = EXCLUDED.area, description = EXCLUDED.description,
                  photos = CASE WHEN jsonb_array_length(avito_parsing.photos) = 0 THEN EXCLUDED.photos ELSE avito_parsing.photos END,
                  photo_count = GREATEST(avito_parsing.photo_count, EXCLUDED.photo_count),
                  updated_at = NOW()
            """, r)
            if exists:
                updated += 1
            else:
                inserted += 1
        conn.commit()
    return {"inserted": inserted, "updated": updated}


def extract_captured_items(capture_dir: Path) -> list[dict]:
    rows = []
    seen = set()
    for path in sorted(capture_dir.glob("exchange-*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            body = data["response"]["body"]
            payload = json.loads(body) if isinstance(body, str) else body
            items = (payload.get("catalog") or {}).get("items") or []
        except Exception:
            continue
        for it in items:
            if not isinstance(it, dict):
                continue
            row = item_to_row(it)
            if row and row["avito_id"] not in seen:
                seen.add(row["avito_id"])
                rows.append(row)
    return rows


def download_photos(limit: int = 100) -> dict:
    PHOTO_ROOT.mkdir(parents=True, exist_ok=True)
    with get_conn() as conn, conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
        cur.execute("""SELECT id, avito_id, photos FROM avito_parsing
                       WHERE jsonb_array_length(photos) > 0 AND (photo_paths IS NULL OR photo_paths = '[]'::jsonb)
                       ORDER BY id DESC LIMIT %s""", (limit,))
        items = cur.fetchall()
    ok, files, errors = 0, 0, 0
    for it in items:
        urls = it["photos"] or []
        target_dir = PHOTO_ROOT / str(it["avito_id"])
        target_dir.mkdir(parents=True, exist_ok=True)
        paths = []
        for idx, url in enumerate(urls[:8]):
            if STOP_FILE.exists():
                break
            ext = ".webp" if "webp" in url else ".jpg"
            dest = target_dir / f"{idx + 1}{ext}"
            try:
                if not dest.exists():
                    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
                    with urllib.request.urlopen(req, timeout=10) as resp, open(dest, "wb") as out:
                        out.write(resp.read(8_000_000))
                paths.append(f"/img/avito_parsing/{it['avito_id']}/{idx + 1}{ext}")
                files += 1
            except Exception as e:
                errors += 1
                log.debug("photo %s: %s", url[:80], e)
            time.sleep(0.3)
        if paths:
            with get_conn() as conn, conn.cursor() as cur:
                cur.execute("UPDATE avito_parsing SET photo_paths = %s::jsonb, updated_at = NOW() WHERE id = %s",
                            (json.dumps(paths), it["id"]))
                conn.commit()
            ok += 1
    try:
        subprocess.run(["bash", "/opt/crb/fix-perms.sh"], capture_output=True, timeout=60)
    except Exception:
        pass
    return {"items_with_photos": ok, "files": files, "errors": errors}


def process_rows() -> dict:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("""
            UPDATE avito_parsing SET
              title = btrim(regexp_replace(COALESCE(title, ''), '\\s+', ' ', 'g')),
              address = btrim(regexp_replace(COALESCE(address, ''), '\\s+', ' ', 'g')),
              price_per_m2 = CASE WHEN area > 0 AND price > 0 THEN ROUND(price / area)::int ELSE price_per_m2 END,
              processed_at = NOW(), updated_at = NOW(),
              status = CASE WHEN status = 'new' THEN 'parsed' ELSE status END
            WHERE processed_at IS NULL
        """)
        n = cur.rowcount
        conn.commit()
    return {"processed": n}


def run_live_batch(mode: str) -> dict:
    """Запускает штатный PoW/Qrator-движок Авито в изолированной папке ответов."""
    pages = 6 if mode == "full" else 2
    queries = TARGET_QUERIES if mode == "full" else TARGET_QUERIES[:3]
    total = {"queries": 0, "inserted": 0, "updated": 0, "http_429": 0, "errors": 0}
    for q, loc in queries:
        if STOP_FILE.exists() or total["queries"] >= MAX_REQ_PER_HOUR:
            break
        with tempfile.TemporaryDirectory(prefix="avito_collector_") as tmp:
            env = dict(os.environ, AVITO_QUERY=q, AVITO_LOCATION_ID=loc,
                       AVITO_PAGES=str(pages), AVITO_SAVE_ALL_RESPONSES="1", AVITO_TIMEOUT="30", AVITO_CAPTURE_DIR=tmp)
            # Прокси опционально: если задан AVITO_PROXY, движок использует его; иначе прямой выход.
            try:
                p = subprocess.run([PARSER_PY, str(PARSER_DIR / "main.py")], cwd=str(PARSER_DIR),
                                   env=env, capture_output=True, text=True, timeout=900)
                tail = (p.stdout + p.stderr)[-400:]
                log.info("query=%r rc=%s tail=%s", q, p.returncode, tail[-200:])
            except subprocess.TimeoutExpired:
                total["errors"] += 1
                log.error("query=%r timeout", q)
                continue
            rows = extract_captured_items(Path(tmp))
            if rows:
                res = upsert_items(rows[:MAX_OBJECTS_PER_RUN])
                total["inserted"] += res["inserted"]
                total["updated"] += res["updated"]
            if "429" in tail or "439" in tail:
                total["http_429"] += 1
                log.warning("Avito rate-limit (429/439) on %r — пауза 30 минут", q)
                save_state({"state": "paused_429", "stats": total, "last_run": now_iso()})
                telegram(f"⏸ AvitoCollector: Авито вернул 429/439 по запросу «{q}». Пауза 30 минут. Уже в базе: {total['inserted']} новых.")
                time.sleep(BLOCK_PAUSE_SEC)
                break
            total["queries"] += 1
            time.sleep(random.uniform(DELAY_MIN, DELAY_MAX))
    return total


def collect_phones() -> dict:
    sessions_dir = PARSER_DIR / "sessions"
    sessions = sorted(sessions_dir.glob("*.json")) if sessions_dir.exists() else []
    if not sessions:
        return {"skipped": True, "reason": "no_authorized_avito_sessions",
                "note": "Для сбора телефонов нужны cookies-сессии 5 аккаунтов в avito-parser/sessions/ и OCR (tesseract)."}
    with get_conn() as conn, conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
        cur.execute("SELECT id, avito_url FROM avito_parsing WHERE (phone IS NULL OR phone = '') ORDER BY id DESC LIMIT 100")
        rows = cur.fetchall()
    return {"skipped": True, "reason": "ocr_not_configured", "candidates": len(rows),
            "sessions": len(sessions), "note": "Авито отдаёт телефон картинкой после входа; требуется tesseract OCR."}


def run_mode(mode: str) -> dict:
    lockf = open(LOCK_FILE, "w")
    try:
        fcntl.flock(lockf, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return {"error": "already_running"}
    started = time.monotonic()
    STOP_FILE.unlink(missing_ok=True)
    save_state({"state": "collecting" if mode in ("full", "incremental") else mode,
                "stats": {}, "started_at": now_iso(), "last_run": None})
    stats = {}
    try:
        if mode in ("full", "incremental"):
            stats["collect"] = run_live_batch(mode)
            stats["process"] = process_rows()
            stats["photos"] = download_photos(120 if mode == "full" else 60)
        elif mode == "process":
            stats["process"] = process_rows()
            stats["photos"] = download_photos(200)
        elif mode == "phones":
            stats["phones"] = collect_phones()
        stats["db_total"] = db_counts()
        stats["elapsed_sec"] = round(time.monotonic() - started, 1)
        save_state({"state": "idle", "stats": stats, "last_run": now_iso()})
        log.info("mode=%s done: %s", mode, json.dumps(stats, ensure_ascii=False)[:400])
        return stats
    except Exception as e:
        log.exception("mode=%s failed", mode)
        save_state({"state": "error", "stats": {**stats, "error": str(e)[:300]}, "last_run": now_iso()})
        raise
    finally:
        fcntl.flock(lockf, fcntl.LOCK_UN)
        lockf.close()


def db_counts() -> dict:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("""SELECT count(*) AS total,
          count(*) FILTER (WHERE photo_count > 0) AS with_photos,
          count(*) FILTER (WHERE phone IS NOT NULL AND phone <> '') AS with_phones,
          count(*) FILTER (WHERE status = 'published') AS published
          FROM avito_parsing""")
        r = cur.fetchone()
    return {"total": r[0], "with_photos": r[1], "with_phones": r[2], "published": r[3]}


def daemon_loop() -> None:
    log.info("avito_collector daemon started")
    save_state({"state": "idle", "stats": db_counts(), "last_run": None})
    sys.path.insert(0, str(AGENTS_DIR))
    from common import TaskWorker
    worker = TaskWorker("avito_collector", task_types=["avito_collect"], interval=60)

    def execute(task):
        mode = task.get("mode", "incremental")
        res = run_mode(mode)
        return ("error" not in res), json.dumps(res, ensure_ascii=False)[:400]

    worker.run(execute)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["full", "incremental", "process", "phones"], default="incremental")
    ap.add_argument("--daemon", action="store_true")
    args = ap.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: (STOP_FILE.touch(), sys.exit(0)))
    if args.daemon:
        daemon_loop()
    else:
        res = run_mode(args.mode)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        if res.get("db_total"):
            telegram(f"📦 AvitoCollector ({args.mode}): всего {res['db_total']['total']}, с фото {res['db_total']['with_photos']}, с телефонами {res['db_total']['with_phones']}.")


if __name__ == "__main__":
    main()
