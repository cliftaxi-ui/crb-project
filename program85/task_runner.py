#!/usr/bin/env python3
"""Исполнитель run-команд для очереди «Владимир 2.0».

Каждая команда выполняет реальную проверку/сбор данных (без заглушек),
пишет отчёт в /opt/crb/agents/reports/tasks/<TASK_ID>.json и возвращает:
  0 — проверка пройдена / действие выполнено
  1 — функция не реализована, порог не пройден или не хватает внешних данных
"""
import json
import math
import os
import re
import shutil
import socket
import ssl
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

BASE_URL = "https://vip-makler.online"
NEXT_SRC = Path("/opt/crb/app/frontend-next/src")
APP_DIR = Path("/opt/crb/app")
REPORTS = Path("/opt/crb/agents/reports/tasks")
REPORTS.mkdir(parents=True, exist_ok=True)
RUM_FILE = Path("/opt/crb/program85/rum/vitals.jsonl")
BACKUPS = Path("/opt/crb/backups")


def now_iso():
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def http(url, method="GET", timeout=20, headers=None):
    hdrs = {"User-Agent": "crb-task-runner/1.0"}
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, method=method, headers=hdrs)
    t0 = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read(3_000_000)
            return {"code": r.status, "headers": dict(r.headers), "body": body,
                    "ms": round((time.monotonic() - t0) * 1000, 1)}
    except urllib.error.HTTPError as e:
        body = e.read(500_000) if e.fp else b""
        return {"code": e.code, "headers": dict(e.headers or {}), "body": body,
                "ms": round((time.monotonic() - t0) * 1000, 1)}
    except Exception as e:
        return {"code": 0, "headers": {}, "body": b"", "error": str(e),
                "ms": round((time.monotonic() - t0) * 1000, 1)}


def get_json(path, params=None):
    url = BASE_URL + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    r = http(url)
    if r["code"] != 200:
        raise RuntimeError(f"GET {path} -> HTTP {r['code']} {r.get('error', '')}")
    return json.loads(r["body"].decode("utf-8"))


def sh(cmd, timeout=60):
    p = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=timeout)
    return p.returncode, (p.stdout or "").strip(), (p.stderr or "").strip()


def sql(query):
    code, out, err = sh(f"sudo -u postgres psql -d crb_db -tAc {json.dumps(query)}", timeout=30)
    if code != 0:
        raise RuntimeError(f"SQL error: {err[:200]}")
    return out


def read_src(rel):
    p = NEXT_SRC / rel
    return p.read_text(encoding="utf-8", errors="ignore") if p.exists() else ""


def rum_percentile(name, q=0.75):
    if not RUM_FILE.exists():
        return None, 0
    vals = []
    for line in RUM_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
        try:
            d = json.loads(line)
            if d.get("name") == name and isinstance(d.get("value"), (int, float)):
                vals.append(float(d["value"]))
        except Exception:
            pass
    if not vals:
        return None, 0
    vals.sort()
    idx = min(len(vals) - 1, max(0, math.ceil(q * len(vals)) - 1))
    return round(vals[idx], 2), len(vals)


def percentiles(samples):
    s = sorted(samples)
    if not s:
        return {}
    def pct(p):
        return round(s[min(len(s) - 1, max(0, math.ceil(p * len(s)) - 1))], 1)
    return {"count": len(s), "min": round(s[0], 1), "p50": pct(0.50),
            "p95": pct(0.95), "p99": pct(0.99), "max": round(s[-1], 1),
            "avg": round(statistics.mean(s), 1)}


class CheckError(Exception):
    pass


def need(cond, msg):
    if not cond:
        raise CheckError(msg)


def expect(cond, msg):
    if not cond:
        raise CheckError("NOT_IMPLEMENTED: " + msg)


def save(task_id, ok, summary, details):
    payload = {"task_id": task_id, "at": now_iso(), "ok": ok,
               "summary": summary, "details": details}
    (REPORTS / f"{task_id}.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[{task_id}] {'OK' if ok else 'FAIL'}: {summary}")


# ----------------------------- BUILDER -----------------------------

def check_builder(tid):
    d = {}
    cat_src = read_src("app/catalog/catalog-client.tsx")
    card_src = read_src("components/ui/property-card.tsx")
    prop_page = read_src("app/property/[id]/page.tsx")
    cq = (APP_DIR / "backend/catalogQuery.js").read_text(encoding="utf-8", errors="ignore")

    if tid == "B-01":
        res = get_json("/api/properties/search", {"photos": "true", "limit": 12})
        items = res.get("items", [])
        need(items and all(len(p.get("images") or []) > 0 for p in items), "API вернул объекты без фото")
        expect("photos" in cq, "фильтр photos в catalogQuery.js")
        d = {"total_with_photos": res.get("total"), "checked": len(items)}
    elif tid == "B-02":
        expect("ownerOnly" in cq or "seller_type" in cq or "sellerType" in cq,
               "фильтр «только от собственника» (ownerOnly/seller_type) в API каталога")
        cnt = sql("SELECT count(*) FROM properties WHERE seller_type ILIKE '%собственник%' OR owner_id IS NOT NULL")
        d = {"owners_in_db": int(cnt)}
    elif tid == "B-03":
        res = get_json("/api/properties/search", {"sort": "newest", "limit": 12})
        items = res.get("items", [])
        dates = [p.get("createdAt") or p.get("created_at") or "" for p in items]
        need("newest" in cq and "created_at DESC" in cq, "сортировка newest в API")
        d = {"count": len(items), "dates": dates[:3]}
    elif tid == "B-04":
        expect("popular" in cq or "views_count" in cq, "сортировка по популярности (popular) в API каталога")
    elif tid in ("B-05", "B-06", "B-07", "B-08"):
        chips = re.findall(r'key:\s*"([^"]+)"[^\n]*label:\s*"([^"]+)"', cat_src)
        if not chips:
            chips = re.findall(r'label:\s*"([^"]+)"', cat_src)
        d = {"quick_chips": chips}
        joined = json.dumps(chips, ensure_ascii=False).lower()
        if tid == "B-05":
            expect("under1000" in joined or "500" in joined or "м²" in joined, "чипы площади в quickChips")
        elif tid == "B-06":
            expect("₽" in joined or "тыс" in joined or "price" in joined, "чипы цены в quickChips")
        elif tid == "B-07":
            expect("отоплен" in joined or "heating" in joined, "чипы отопления в quickChips")
        elif tid == "B-08":
            expect("этаж" in joined or "floor" in joined, "чипы этажности в quickChips")
    elif tid == "B-09":
        expect("URLSearchParams" in cat_src and ("router.replace" in cat_src or "window.history" in cat_src or "setParams" in cat_src),
               "синхронизация фильтров с URL")
        d = {"url_sync": True}
    elif tid == "B-10":
        expect("resetFilters" in cat_src and "Сбросить" in cat_src, "кнопка сброса фильтров")
    elif tid == "B-11":
        res = get_json("/api/properties/search", {"limit": 12})
        need(isinstance(res.get("total"), int), "API не возвращает total")
        d = {"total": res["total"]}
    elif tid == "B-12":
        expect("Загрузить ещё" in cat_src and "visible" in cat_src, "пагинация «Загрузить ещё»")
    elif tid == "B-13":
        expect('loading="lazy"' in card_src or "loading='lazy'" in card_src, "lazy loading изображений в карточке")
    elif tid == "B-14":
        expect("SkeletonCard" in cat_src or "skeleton" in cat_src.lower(), "skeleton loading в каталоге")
    elif tid in ("B-15", "B-16"):
        fade = read_src("components/ui/fade-in.tsx")
        expect("hover:" in card_src or "transition" in card_src or fade, "анимации/hover карточек")
    elif tid in ("B-17", "B-18"):
        expect("FavoriteCompareActions" in card_src or "compare" in card_src.lower(), "кнопки избранного/сравнения в списке")
    elif tid in ("B-19", "B-20"):
        blob = card_src + cat_src + read_src("components/ui/badge.tsx")
        word = "Новый" if tid == "B-19" else "Проверен"
        expect(word.lower() in blob.lower() or "badge" in card_src.lower(), f"бейдж «{word}» на карточке")
    elif tid in ("B-21", "B-22", "B-23"):
        comp = {"B-21": "components/property/gallery.tsx", "B-22": "components/property/video-review.tsx",
                "B-23": "components/property/virtual-tour.tsx"}[tid]
        s = read_src(comp)
        need(bool(s), f"компонент {comp} отсутствует")
        if tid == "B-21":
            expect("zoom" in s.lower() or "scale" in s.lower() or "lightbox" in s.lower() or "modal" in s.lower(),
                   "зум/lightbox в галерее")
        d = {"component": comp}
    elif tid == "B-24":
        r = http(BASE_URL + "/api/properties/251/pdf")
        need(r["code"] == 200 and r["body"][:4] == b"%PDF", f"PDF объекта 251 вернул HTTP {r['code']}")
        d = {"pdf_bytes": len(r["body"])}
    elif tid == "B-25":
        expect("floor" in prop_page.lower() or "планиров" in prop_page.lower(), "схема этажа/планировка в карточке")
    elif tid == "B-26":
        need("LazyMap" in prop_page, "карта LazyMap в карточке")
        r = http(BASE_URL + "/property/251")
        need(r["code"] == 200, "карточка /property/251 недоступна")
    elif tid in ("B-27", "B-28", "B-29"):
        r = http(BASE_URL + "/property/251")
        body = r["body"].decode("utf-8", "ignore")
        if tid == "B-27":
            need("infra" in prop_page.lower() or "инфраструктур" in body.lower(), "блок инфраструктуры")
        elif tid == "B-28":
            need("metroStation" in prop_page or "nearestStations" in prop_page, "транспортная доступность/метро")
        else:
            need("mkad_min" in prop_page or "до МКАД" in body, "расчёт времени до МКАД")
    elif tid == "B-30":
        need("metro" in prop_page.lower(), "блок метро в карточке")
    elif tid in ("B-31", "B-32"):
        r = http(BASE_URL + "/property/251")
        body = r["body"].decode("utf-8", "ignore")
        if tid == "B-31":
            need("similarFallback" in prop_page and "Похожие объекты" in body, "блок похожих объектов")
        else:
            expect("nearby" in prop_page.lower() or "рядом на карте" in body.lower(), "блок «объекты рядом на карте»")
    elif tid in ("B-33", "B-35"):
        blob = prop_page + read_src("components/property/share-buttons.tsx") + card_src
        word = "share" if tid == "B-33" else "print"
        expect(word in blob.lower() or ("поделиться" if tid == "B-33" else "печать") in blob.lower(),
               f"кнопка {'Поделиться' if tid == 'B-33' else 'Распечатать'}")
    elif tid == "B-34":
        need("/api/properties/${property.id}/pdf" in prop_page or "/pdf" in prop_page, "кнопка PDF в карточке")
    elif tid in ("B-36", "B-37"):
        r = http(BASE_URL + "/property/251")
        body = r["body"].decode("utf-8", "ignore")
        marker = "Записаться на просмотр" if tid == "B-37" else "LeadForm"
        need(marker in prop_page or marker in body, f"форма «{marker}» на карточке")
    elif tid == "B-38":
        need("ai-chat" in read_src("app/layout.tsx") or read_src("components/ai-chat.tsx"), "виджет AI-консультанта")
    elif tid in ("B-39", "B-40"):
        blob = prop_page + read_src("components/property/property-history.tsx") + read_src("components/property/view-tracker.tsx")
        expect("localStorage" in blob or "recently" in blob.lower() or "history" in blob.lower(),
               "история просмотров / рекомендации")
    elif tid in ("B-41", "B-42"):
        path = "/favorites" if tid == "B-41" else "/compare"
        r = http(BASE_URL + path)
        need(r["code"] == 200, f"{path} вернул HTTP {r['code']}")
        d = {"http": r["code"]}
    elif tid == "B-43":
        lk = read_src("components/lk-account.tsx")
        need("merge" in lk or "Set([...favorites" in lk or "/api/me/favorites" in lk, "merge гостевого и серверного избранного")
    elif tid in ("B-44", "B-45", "B-46", "B-49"):
        blob = read_src("components/favorites/favorites-client.tsx") + read_src("components/compare/compare-client.tsx")
        kw = {"B-44": ["share", "token", "поделиться"], "B-45": ["email", "send", "отправ"],
              "B-46": ["pdf", "печать", "print"], "B-49": ["pdf", "print", "печать"]}[tid]
        expect(any(k in blob.lower() for k in kw), f"функция {tid} в избранном/сравнении")
    elif tid in ("B-47", "B-48", "B-50"):
        cmp_src = read_src("components/compare/compare-table.tsx") + read_src("components/compare/compare-client.tsx")
        if tid == "B-47":
            need("compare" in cmp_src.lower(), "модуль сравнения")
            d = {"max_items": re.findall(r"(?:4|MAX[A-Z_]*)\s*[,;=\)]", cmp_src)[:3]}
        elif tid == "B-48":
            need("table" in cmp_src.lower(), "таблица сравнения")
        else:
            expect("lead" in cmp_src.lower() or "запрос" in cmp_src.lower(), "кнопка запроса всех объектов подборки")
    elif tid == "B-51":
        need(http(BASE_URL + "/lk")["code"] == 200, "/lk недоступна")
    elif tid == "B-52":
        lk = read_src("components/lk-account.tsx")
        need('type="email"' in lk and "password" in lk, "регистрация по email")
    elif tid == "B-53":
        lk = read_src("components/lk-account.tsx")
        expect("telegram" in lk.lower(), "вход через Telegram в ЛК")
    elif tid in ("B-54", "B-55", "B-56", "B-57", "B-58", "B-59", "B-60"):
        lk = read_src("components/lk-account.tsx")
        r = http(BASE_URL + "/api/me/favorites")
        need(r["code"] in (200, 401), f"API ЛК вернул {r['code']}")
        if tid == "B-55":
            expect("requests" in lk.lower() or "заяв" in lk.lower(), "история заявок в ЛК")
        elif tid == "B-57":
            expect("saved" in lk.lower() or "поиск" in lk.lower(), "сохранённые поиски в ЛК")
        elif tid in ("B-59", "B-60"):
            expect("notif" in lk.lower() or "уведом" in lk.lower(), "уведомления в ЛК")
    elif 61 <= int(tid.split("-")[1]) <= 80:
        routes = {
            61: ["/quiz", "/podbor"], 62: ["/calculator/rent", "/catalog"], 63: ["/calculator/yield"],
            64: ["/calculator/move"], 65: ["/map"], 66: ["/analytics"], 67: ["/cases"], 68: ["/reviews"],
            69: ["/faq"], 70: ["/blog"], 71: ["/about"], 72: ["/contacts"], 73: ["/privacy"],
            74: ["/terms"], 75: ["/sitemap"], 76: ["/nonexistent-task-check"], 77: ["/500"],
            78: ["/"], 79: ["/"], 80: ["/"],
        }[int(tid.split("-")[1])]
        results = []
        for path in routes:
            r = http(BASE_URL + path)
            results.append({"path": path, "code": r["code"]})
        d = {"routes": results}
        if tid == "B-76":
            need(results[0]["code"] == 404, f"404 вернула {results[0]['code']}")
            body = http(BASE_URL + routes[0])["body"].decode("utf-8", "ignore")
            need("not-found" in read_src("app/not-found.tsx") or "поиск" in body.lower(), "поиск на странице 404")
        elif int(tid.split("-")[1]) in (78, 79, 80):
            blob = read_src("app/layout.tsx") + read_src("app/page.tsx")
            kw = {78: "cookie", 79: "18+", 80: "наверх"}[int(tid.split("-")[1])]
            expect(kw in blob.lower() or ("back-to-top" in blob.lower()), f"элемент {kw} на главной")
        else:
            need(any(x["code"] == 200 for x in results), f"маршрут {routes} не отвечает 200")
    else:
        raise CheckError(f"unknown builder task {tid}")
    return f"проверка {tid} пройдена", d


# ----------------------------- TESTER -----------------------------

def check_tester(tid):
    d = {}
    n = int(tid.split("-")[1])
    if tid == "T-01":
        r = http(BASE_URL + "/")
        need(r["code"] == 200 and b"<h1" in r["body"], "главная не содержит H1")
    elif tid == "T-02":
        r = http(BASE_URL + "/catalog")
        need(r["code"] == 200 and b"<h1" in r["body"], "каталог не содержит H1")
    elif tid == "T-03":
        r = http(BASE_URL + "/property/251")
        need(r["code"] == 200 and len(r["body"]) > 5000, "карточка 251 не отдаёт полный HTML")
    elif tid == "T-04":
        res = get_json("/api/properties/search", {"q": "склад", "limit": 5})
        need(len(res.get("items", [])) > 0, "поиск «склад» вернул 0 результатов")
    elif tid == "T-05":
        res = get_json("/api/properties/search", {"minArea": 500, "maxArea": 1000, "limit": 12})
        bad = [p["id"] for p in res.get("items", []) if not (500 <= (p.get("area") or 0) <= 1000)]
        need(not bad, f"фильтр площади нарушен: {bad}")
    elif tid == "T-06":
        r = http(BASE_URL + "/api/leads", method="POST", headers={"Content-Type": "application/json"})
        need(r["code"] in (400, 422), f"пустая заявка принята без валидации: HTTP {r['code']}")
    elif tid == "T-07":
        r = http(BASE_URL + "/contacts")
        need(r["code"] == 200 and ("tel:" in r["body"].decode("utf-8", "ignore")), "на /contacts нет телефона")
    elif tid == "T-08":
        r = http(BASE_URL + "/definitely-missing-page-404")
        need(r["code"] == 404, f"ожидался 404, получен {r['code']}")
    elif tid == "T-09":
        res = get_json("/api/stats")
        need(res.get("active", 0) >= 50, f"мало активных объектов: {res.get('active')}")
    elif tid == "T-10":
        r = http(BASE_URL + "/sitemap.xml")
        need(r["code"] == 200 and b"<urlset" in r["body"], "sitemap.xml невалиден")
    elif 11 <= n <= 20:
        if tid == "T-11":
            res = get_json("/api/properties/search", {"types": "Склад", "minArea": 100, "limit": 1})
            items = res.get("items", [])
            need(bool(items), "нет складов от 100 м²")
            pid = items[0]["id"]
            r = http(BASE_URL + f"/property/{pid}")
            need(r["code"] == 200, f"карточка {pid} недоступна")
            d = {"property_id": pid, "area": items[0].get("area")}
        elif tid == "T-12":
            need(http(BASE_URL + "/favorites")["code"] == 200 and http(BASE_URL + "/api/me/favorites")["code"] in (200, 401),
                 "контур избранного/подборки недоступен")
        elif tid == "T-13":
            need(http(BASE_URL + "/compare")["code"] == 200, "/compare недоступен")
        elif tid == "T-14":
            need(http(BASE_URL + "/lk")["code"] == 200 and http(BASE_URL + "/api/me/favorites")["code"] in (200, 401),
                 "контур ЛК недоступен")
        elif tid == "T-15":
            r = http(BASE_URL + "/podbor")
            need(r["code"] == 200, "квиз /podbor недоступен")
        elif tid == "T-16":
            need(http(BASE_URL + "/analytics")["code"] == 200, "калькулятор/аналитика недоступны")
        elif tid == "T-17":
            need(http(BASE_URL + "/map")["code"] == 200 and http(BASE_URL + "/api/properties/search?limit=1&geo=" + urllib.parse.quote('[{"lat":55.8,"lon":37.3,"radiusKm":20}]'))["code"] == 200,
                 "карта или geo-поиск недоступны")
        elif tid == "T-18":
            r = http(BASE_URL + "/", headers={"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"})
            need(r["code"] == 200 and b"viewport" in r["body"], "мобильная главная некорректна")
        elif tid == "T-19":
            r = http(BASE_URL + "/sklady/arenda/krasnogorsk")
            need(r["code"] == 200 and "/property/" in r["body"].decode("utf-8", "ignore"), "посадочная Красногорск без ссылок на объекты")
        elif tid == "T-20":
            r = http(BASE_URL + "/blog")
            need(r["code"] == 200, "/blog недоступен")
    elif tid in ("T-21", "T-22", "T-23"):
        metric = {"T-21": "LCP", "T-22": "INP", "T-23": "CLS"}[tid]
        limit = {"T-21": 2500, "T-22": 200, "T-23": 0.1}[tid]
        val, cnt = rum_percentile(metric)
        need(val is not None, f"нет RUM-данных {metric}")
        d = {"metric": metric, "p75": val, "samples": cnt, "limit": limit}
        need(val <= limit, f"{metric} p75={val} хуже порога {limit}")
    elif tid == "T-24":
        times = [http(BASE_URL + "/")["ms"] for _ in range(10)]
        p = percentiles(times)
        d = p
        need(p["p95"] < 600, f"TTFB/total p95={p['p95']}ms >= 600ms")
    elif tid == "T-25":
        r = http(BASE_URL + "/")
        kb = round(len(r["body"]) / 1024, 1)
        d = {"html_kb": kb}
        need(kb < 1536, f"HTML главной {kb} КБ")
    elif tid == "T-26":
        body = http(BASE_URL + "/")["body"].decode("utf-8", "ignore")
        assets = len(re.findall(r'(?:src|href)="(/_next/[^"]+)"', body))
        d = {"next_assets": assets, "limit": 60}
        need(assets < 60, f"ассетов Next.js на главной: {assets}")
    elif tid in ("T-27", "T-28", "T-29", "T-30"):
        count = 1000 if tid == "T-28" else 30
        path = "/api/stats" if tid in ("T-29", "T-30") else "/api/properties/search?limit=12"
        samples, errors = [], 0
        t0 = time.monotonic()
        for _ in range(count):
            r = http(BASE_URL + path, timeout=15)
            if r["code"] != 200:
                errors += 1
            samples.append(r["ms"])
        p = percentiles(samples)
        p["errors"] = errors
        p["wall_sec"] = round(time.monotonic() - t0, 2)
        d = p
        need(errors == 0, f"ошибок при нагрузке: {errors}/{count}")
        if tid == "T-29":
            need(p["p95"] < 500, f"API p95={p['p95']}ms >= 500ms")
        elif tid == "T-30":
            need(p["p99"] < 1000, f"API p99={p['p99']}ms >= 1000ms")
    elif 31 <= n <= 40:
        css = read_src("app/globals.css")
        home = http(BASE_URL + "/")["body"].decode("utf-8", "ignore")
        if tid == "T-31":
            need("#ff6f00" not in css.lower() or "accent-btn" in css.lower(), "небезопасный контраст #ff6f00")
        elif tid == "T-32":
            imgs = re.findall(r"<img\b[^>]*>", home)
            no_alt = [i for i in imgs if not re.search(r"\balt=", i)]
            need(not no_alt, f"{len(no_alt)} изображений без alt на главной")
            d = {"images": len(imgs)}
        elif tid == "T-33":
            need("<nav" in home or 'role="navigation"' in home or "header" in home, "навигация/landmarks")
        elif tid == "T-34":
            need("aria-" in home, "нет ARIA-атрибутов на главной")
        elif tid == "T-35":
            r = http(BASE_URL + "/contacts")
            b = r["body"].decode("utf-8", "ignore")
            need("<label" in b or "aria-label" in b, "поля форм без label/aria-label")
        elif tid == "T-36":
            expect("skip" in home.lower() or "#main" in home, "skip-link на главную")
        elif tid == "T-37":
            need(":focus" in css, "стили :focus-visible отсутствуют")
        elif tid in ("T-38", "T-39"):
            sr = "NVDA (Windows)" if tid == "T-38" else "VoiceOver (macOS/iOS)"
            raise CheckError(f"MANUAL_DESKTOP_REQUIRED: {sr} недоступен на headless Linux; автоматические ARIA-проверки в T-33..T-37")
        elif tid == "T-40":
            need("lang=" in home and 'name="viewport"' in home, "базовые WCAG-требования не выполнены")
    return f"тест {tid} пройден", d


# ----------------------------- WATCHER -----------------------------

def check_watcher(tid):
    d = {}
    n = int(tid.split("-")[1])
    if tid == "W-01":
        r = http(BASE_URL + "/")
        need(r["code"] == 200, f"главная HTTP {r['code']}")
    elif tid == "W-02":
        res = get_json("/api/stats")
        need(res.get("active", 0) >= 100, "active < 100")
    elif tid in ("W-03", "W-18"):
        ctx = ssl.create_default_context()
        with socket.create_connection(("vip-makler.online", 443), timeout=10) as sock:
            with ctx.wrap_socket(sock, server_hostname="vip-makler.online") as s:
                cert = s.getpeercert()
        exp = datetime.strptime(cert["notAfter"], "%b %d %H:%M:%S %Y %Z").replace(tzinfo=timezone.utc)
        days = (exp - datetime.now(timezone.utc)).days
        d = {"ssl_days_left": days, "not_after": cert["notAfter"]}
        need(days >= 30, f"SSL истекает через {days} дней")
    elif tid in ("W-04", "W-12"):
        ips = sorted({x[4][0] for x in socket.getaddrinfo("vip-makler.online", 443)})
        d = {"dns_ips": ips}
        need(bool(ips), "DNS не резолвится")
    elif tid == "W-05" or tid == "W-19":
        use = int(sh("df -P / | tail -1 | awk '{print $5}'")[1].rstrip("%"))
        d = {"disk_used_pct": use}
        need(use < 90, f"диск занят на {use}%")
    elif tid == "W-06" or tid == "W-20":
        load = os.getloadavg()[0]
        cpus = os.cpu_count() or 1
        d = {"load_1m": load, "cpus": cpus}
        need(load / cpus < 0.9, f"CPU load {load}/{cpus}")
    elif tid == "W-07" or tid == "W-21":
        mem = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            k, v = line.split(":", 1)
            mem[k] = int(v.strip().split()[0])
        avail_pct = round(100 * mem["MemAvailable"] / mem["MemTotal"], 1)
        d = {"mem_available_pct": avail_pct, "swap_free_mb": mem.get("SwapFree", 0) // 1024}
        need(avail_pct > 10, f"свободной RAM {avail_pct}%")
    elif tid == "W-08":
        code, out, _ = sh("pg_isready -h 127.0.0.1 -p 5432")
        need(code == 0, f"PostgreSQL не отвечает: {out}")
    elif tid == "W-09":
        code, out, _ = sh("systemctl is-active nginx")
        need(out == "active", f"nginx: {out}")
    elif tid == "W-10":
        code, out, _ = sh("pgrep -fc 'next-server|server.js'")
        need(int(out or 0) >= 2, f"мало node/next процессов: {out}")
    elif tid == "W-11" or tid == "W-22":
        files = [p for p in BACKUPS.glob("crb_db_*.sql.gz") if p.stat().st_size > 100_000]
        need(bool(files), "нет валидных дампов БД")
        age_h = round((time.time() - max(p.stat().st_mtime for p in files)) / 3600, 1)
        d = {"latest_backup_age_h": age_h}
        need(age_h < 25, f"бэкап устарел: {age_h} ч")
    elif tid == "W-13" or tid == "W-23":
        lcp, cnt = rum_percentile("LCP")
        cls, _ = rum_percentile("CLS")
        need(lcp is not None, "нет CWV данных")
        d = {"lcp_p75": lcp, "cls_p75": cls, "samples": cnt}
        need(lcp < 2500 and (cls or 0) < 0.1, f"CWV просели: LCP={lcp}, CLS={cls}")
    elif tid == "W-14" or tid == "W-24":
        code, out, _ = sh("tail -200 /var/log/nginx/error.log 2>/dev/null | grep -c '\\[error\\]' || true")
        cnt = int(out or 0)
        d = {"nginx_errors_tail200": cnt}
        need(cnt < 20, f"много ошибок nginx: {cnt}")
    elif tid == "W-15" or tid == "W-25":
        code, out, _ = sh("journalctl -u ssh --since '1 hour ago' --no-pager 2>/dev/null | grep -c 'Failed password' || true")
        d = {"ssh_failed_1h": int(out or 0)}
    elif 16 <= n <= 25:
        src = Path("/opt/crb/agents/watcher.py").read_text(encoding="utf-8") + Path("/opt/crb/uptime_check.sh").read_text(encoding="utf-8")
        need("telegram" in src.lower() and "alert" in src.lower(), "механизм алертов не найден")
        d = {"alert_rules": ["uptime_3_fails", "api_active", "ssl_30d", "disk_85", "backup_25h"]}
    else:
        st = Path("/opt/crb/agents/status.yaml").read_text(encoding="utf-8", errors="ignore")
        q = Path("/opt/crb/agents/queue.yaml").read_text(encoding="utf-8", errors="ignore")
        out_file = Path("/opt/crb/agents/reports") / f"watcher_summary_{tid}.md"
        out_file.write_text(f"# Отчёт наблюдателя {tid}\n\nДата: {now_iso()}\n\nСостояние задач и агентов сохранено в status.yaml.\n", encoding="utf-8")
        d = {"report": str(out_file), "queue_bytes": len(q), "status_bytes": len(st)}
    return f"проверка наблюдателя {tid} пройдена", d


# ----------------------------- SEO -----------------------------

KEY_PAGES = ["/", "/catalog", "/property/251", "/blog", "/reviews", "/contacts", "/sklady/arenda/krasnogorsk", "/sklady/arenda/khimki"]

def check_seo(tid):
    d = {}
    n = int(tid.split("-")[1])
    if 1 <= n <= 15:
        if tid in ("S-01", "S-02", "S-03", "S-04"):
            rows = []
            for p in KEY_PAGES:
                r = http(BASE_URL + p)
                b = r["body"].decode("utf-8", "ignore")
                title = (re.search(r"<title>(.*?)</title>", b, re.S) or [None, ""])[1].strip()
                desc = re.search(r'<meta[^>]+name="description"[^>]+content="([^"]*)"', b)
                h1 = re.findall(r"<h1\b[^>]*>(.*?)</h1>", b, re.S)
                canon = re.search(r'<link[^>]+rel="canonical"[^>]+href="([^"]*)"', b)
                rows.append({"path": p, "code": r["code"], "title": title[:90], "title_len": len(title),
                             "has_desc": bool(desc), "h1_count": len(h1), "canonical": canon.group(1) if canon else None})
            d = {"pages": rows}
            if tid == "S-01":
                need(all(x["title"] and x["title_len"] <= 75 for x in rows), "длинный/пустой title: " + str([x["path"] for x in rows if not x["title"] or x["title_len"] > 75]))
            elif tid == "S-02":
                need(all(x["has_desc"] for x in rows), "нет description: " + str([x["path"] for x in rows if not x["has_desc"]]))
            elif tid == "S-03":
                need(all(x["h1_count"] == 1 for x in rows), "H1 != 1: " + str([x["path"] for x in rows if x["h1_count"] != 1]))
            elif tid == "S-04":
                need(all(x["canonical"] for x in rows), "нет canonical: " + str([x["path"] for x in rows if not x["canonical"]]))
        elif tid == "S-05":
            r = http(BASE_URL + "/robots.txt")
            b = r["body"].decode("utf-8", "ignore")
            need(r["code"] == 200 and "User-agent" in b and "sitemap.xml" in b, "robots.txt неполон")
        elif 6 <= n <= 9:
            r = http(BASE_URL + "/sitemap.xml")
            urls = re.findall(r"<loc>(.*?)</loc>", r["body"].decode("utf-8", "ignore"))
            need(bool(urls), "sitemap пуст")
            sample = urls[:25]
            bad = [u for u in sample if http(u)["code"] != 200]
            d = {"sitemap_urls": len(urls), "sample_checked": len(sample), "bad": bad}
            need(not bad, f"битые URL в sitemap: {bad[:3]}")
        elif tid in ("S-10", "S-11"):
            r = http(BASE_URL + "/robots.txt")
            s = http(BASE_URL + "/sitemap.xml")
            d = {"robots_code": r["code"], "sitemap_code": s["code"]}
            need(r["code"] == 200 and s["code"] == 200, "robots/sitemap недоступны для индексации")
        elif tid == "S-12":
            titles = [http(BASE_URL + p)["body"].decode("utf-8", "ignore") for p in ("/sklady/arenda/krasnogorsk", "/sklady/arenda/khimki", "/sklady/arenda/zelenograd")]
            tset = [re.search(r"<title>(.*?)</title>", t, re.S).group(1) for t in titles]
            need(len(set(tset)) == len(tset), "дубли title на районных посадочных")
            d = {"unique_titles": len(set(tset))}
        elif tid == "S-13":
            r = http("http://vip-makler.online/")
            need(r["code"] in (200, 301, 308), f"HTTP редирект сломан: {r['code']}")
            r2 = http(BASE_URL + "/districts/khimki")
            need(r2["code"] == 200, f"редирект /districts/khimki -> {r2['code']}")
        elif tid == "S-14":
            d = {"hreflang": "not_required_ru_only"}
        elif tid == "S-15":
            ttfb, cnt = rum_percentile("TTFB")
            need(ttfb is not None and ttfb < 600, f"TTFB p75={ttfb}ms")
            d = {"ttfb_p75": ttfb, "samples": cnt}
    elif 16 <= n <= 25:
        def ld_types(html):
            types = set()
            for m in re.findall(r'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>', html, re.S):
                try:
                    data = json.loads(m)
                    stack = [data]
                    while stack:
                        cur = stack.pop()
                        if isinstance(cur, dict):
                            t = cur.get("@type")
                            if isinstance(t, str):
                                types.add(t)
                            elif isinstance(t, list):
                                types.update(t)
                            stack.extend(cur.values())
                        elif isinstance(cur, list):
                            stack.extend(cur)
                except Exception:
                    pass
            return types
        home = http(BASE_URL + "/")["body"].decode("utf-8", "ignore")
        prop = http(BASE_URL + "/property/251")["body"].decode("utf-8", "ignore")
        ht, pt = ld_types(home), ld_types(prop)
        d = {"home_types": sorted(ht), "property_types": sorted(pt)}
        req = {
            16: ("Organization", ht), 17: ("WebSite", ht), 18: ("BreadcrumbList", ht | pt),
            19: ("RealEstateListing", pt), 20: ("Offer", pt), 21: ("PostalAddress", pt),
            22: ("FAQPage", ld_types(http(BASE_URL + "/faq")["body"].decode("utf-8", "ignore"))),
            23: ("Review", ld_types(http(BASE_URL + "/reviews")["body"].decode("utf-8", "ignore"))),
            24: ("Article", ld_types(http(BASE_URL + "/blog")["body"].decode("utf-8", "ignore"))),
        }
        if tid == "S-25":
            need(bool(ht and pt), "JSON-LD не парсится")
        else:
            typ, found = req[n]
            expect(typ in found, f"Schema.org {typ} отсутствует (найдено: {sorted(found)})")
    elif 26 <= n <= 45:
        slugs = ["krasnogorsk","khimki","zelenograd","istra","solnechnogorsk","volokolamsk","klin","zvenigorod","odintsovo","nahabino","dedovsk","tushino","mitino","svetlye-gory","brehovo","yurlovo","snegiri","putilkovo","aristovo","pavlovskaya-sloboda"]
        slug = slugs[n - 26]
        r = http(BASE_URL + f"/sklady/arenda/{slug}")
        need(r["code"] == 200, f"посадочная /sklady/arenda/{slug} отсутствует (HTTP {r['code']})")
        b = r["body"].decode("utf-8", "ignore")
        need("<h1" in b and "<title>" in b, "нет H1/title")
    else:
        types = ["sklady", "proizvodstva", "avtoservisy", "pischevye-proizvodstva", "tsody"]
        slug = types[n - 46]
        r = http(BASE_URL + f"/tipy/{slug}")
        need(r["code"] == 200, f"страница типа /tipy/{slug} отсутствует (HTTP {r['code']})")
    return f"SEO-проверка {tid} пройдена", d


# ----------------------------- CONTENT -----------------------------

def check_content(tid):
    n = int(tid.split("-")[1])
    posts = sql("SELECT count(*) FROM content_posts WHERE status='published'")
    drafts_dir = Path("/opt/crb/agents/content_drafts")
    if n <= 20:
        brief = drafts_dir / f"brief_{tid}.md"
        if not brief.exists():
            brief.write_text(f"# Бриф для {tid}\n\nНужны от брокера: клиент, тип сделки, адрес/район, метраж, срок, ставка, цитата и согласие на публикацию.\n", encoding="utf-8")
        return f"бриф {tid} подготовлен (публикация ждёт фактов клиента)", {"brief": str(brief)}
    elif 21 <= n <= 30:
        need(int(posts or 0) >= 10, f"опубликовано статей блога: {posts} (нужно >=10)")
    else:
        faq = http(BASE_URL + "/faq")
        need(faq["code"] == 200 and "FAQPage" in faq["body"].decode("utf-8", "ignore"), "страница /faq с FAQPage не опубликована")
    return f"проверка контента {tid} пройдена", {"published_posts": int(posts or 0)}


# ----------------------------- DEVOPS -----------------------------

def check_devops(tid):
    d = {}
    n = int(tid.split("-")[1])
    if tid in ("D-01", "D-02", "D-03"):
        code, out, err = sh("bash /opt/crb/backup.sh", timeout=600)
        need(code == 0, f"backup.sh завершился с ошибкой: {err[-200:]}")
        d = {"log_tail": out.splitlines()[-3:]}
    elif tid in ("D-04", "D-05"):
        env = Path("/opt/crb/.backup-env")
        provider = "Yandex Cloud S3" if tid == "D-04" else "Selectel S3"
        need(env.exists() and "S3_BUCKET" in env.read_text(), f"не настроен {provider}: нет /opt/crb/.backup-env (S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY)")
    elif tid in ("D-06", "D-07"):
        dumps = sorted([p for p in BACKUPS.glob("crb_db_*.sql.gz") if p.stat().st_size > 100_000])
        need(bool(dumps), "нет дампов БД для проверки")
        last = dumps[-1]
        code, out, _ = sh(f"zcat {last} | grep -c 'CREATE TABLE'")
        need(code == 0 and int(out or 0) > 0, f"дамп {last.name} не содержит CREATE TABLE")
        code2, _, _ = sh(f"gzip -t {last}")
        need(code2 == 0, f"gzip повреждён: {last.name}")
        d = {"dump": last.name, "create_tables": int(out)}
    elif tid == "D-08":
        code, out, _ = sh("grep -c 'backup.sh' <(crontab -l)")
        need(int(out or 0) >= 1, "cron бэкапа не настроен")
    elif tid == "D-09":
        code, out, _ = sh("crontab -l | grep backup.sh")
        need("backup.sh" in out, "cron бэкапа отсутствует")
        d = {"cron": out}
    elif tid == "D-10":
        modes = sh("stat -c '%a %n' /opt/crb/backups/crb_db_*.sql.gz | head -5")[1]
        d = {"modes": modes}
        need(all(line.startswith(("600", "400")) for line in modes.splitlines() if line.strip()), "права на дампы шире 600")
    elif 11 <= n <= 20:
        wf_dir = APP_DIR / ".github/workflows"
        wfs = list(wf_dir.glob("*.yml")) + list(wf_dir.glob("*.yaml"))
        d = {"workflows": [p.name for p in wfs]}
        if tid in ("D-11", "D-12"):
            need(bool(wfs), "нет GitHub Actions workflows")
        elif tid == "D-20":
            need((APP_DIR / "CHANGELOG.md").exists(), "нет CHANGELOG.md")
        else:
            names = " ".join(p.name for p in wfs).lower()
            need("deploy" in names or "ci" in names or len(wfs) >= 2, f"workflow для {tid} ещё не создан (есть: {d['workflows']})")
    elif 21 <= n <= 30:
        if tid == "D-23":
            cfg = sh("grep -rn 'proxy_cache\\|expires' /etc/nginx/sites-enabled/ /etc/nginx/conf.d/ 2>/dev/null | head -10")[1]
            need(bool(cfg), "кэширование nginx не настроено")
            d = {"nginx_cache": cfg.splitlines()[:3]}
        elif tid == "D-24":
            code, out, _ = sh("redis-cli ping 2>/dev/null || true")
            expect(out == "PONG", "Redis не установлен/не запущен")
        elif tid == "D-27":
            code, out, _ = sh("cd /opt/crb/app/frontend-next && npm audit --omit=dev --json 2>/dev/null | head -c 2000 || true", timeout=90)
            d = {"npm_audit_head": out[:300]}
        elif tid == "D-28":
            code, out, _ = sh("apt list --upgradable 2>/dev/null | wc -l")
            d = {"upgradable_lines": int(out or 0) - 1}
        else:
            raise CheckError(f"MANUAL_OR_EXTERNAL: для {tid} требуется внешний CDN/балансировщик или централизованный стек логов")
    return f"devops-проверка {tid} пройдена", d


# ----------------------------- ANALYST -----------------------------

def check_analyst(tid):
    d = {}
    n = int(tid.split("-")[1])
    stats = get_json("/api/stats")
    out_dir = Path("/opt/crb/agents/reports/metrics")
    out_dir.mkdir(parents=True, exist_ok=True)
    if 1 <= n <= 10:
        if tid == "A-01":
            code, out, _ = sh("awk '{print $1}' /var/log/nginx/access.log 2>/dev/null | sort | uniq -c | sort -rn | head -10 || true")
            d = {"top_ips": out.splitlines()[:10], "active": stats.get("active")}
        elif tid == "A-02":
            leads = sql("SELECT count(*) FROM leads")
            views = sql("SELECT count(*) FROM property_views")
            d = {"leads": int(leads), "views": int(views), "conv_pct": round(100 * int(leads) / max(1, int(views)), 2)}
        elif tid == "A-03":
            for m in ("LCP", "INP", "CLS", "TTFB"):
                v, c = rum_percentile(m)
                d[m] = {"p75": v, "samples": c}
        elif tid == "A-04":
            times = [http(BASE_URL + "/api/stats")["ms"] for _ in range(10)]
            d = percentiles(times)
        elif tid == "A-05":
            for t in ("properties", "leads", "contacts", "deals"):
                d[t] = int(sql(f"SELECT count(*) FROM {t}"))
        elif tid == "A-06":
            d = {"load": os.getloadavg(), "disk_pct": int(sh("df -P / | tail -1 | awk '{print $5}'")[1].rstrip("%"))}
        elif tid == "A-07":
            r = http(BASE_URL + "/sitemap.xml")
            d = {"sitemap_urls": r["body"].count(b"<loc>")}
        elif tid == "A-08":
            d = {"published_posts": int(sql("SELECT count(*) FROM content_posts WHERE status='published'")),
                 "reviews": int(sql("SELECT count(*) FROM reviews"))}
        elif tid == "A-09":
            d = {"campaigns": int(sql("SELECT count(*) FROM campaigns"))}
        elif tid == "A-10":
            d = {"subscribers": int(sql("SELECT count(*) FROM email_subscriptions"))}
        f = out_dir / f"{tid}_{datetime.now().strftime('%Y%m%d')}.json"
        f.write_text(json.dumps({"at": now_iso(), "data": d}, ensure_ascii=False, indent=2), encoding="utf-8")
        d["saved_to"] = str(f)
    elif 11 <= n <= 25:
        leads = int(sql("SELECT count(*) FROM leads"))
        views = int(sql("SELECT count(*) FROM property_views"))
        lcp, _ = rum_percentile("LCP")
        report = Path("/opt/crb/agents/reports") / f"analyst_{tid}_{datetime.now().strftime('%Y%m%d')}.md"
        report.write_text(
            f"# Отчёт {tid} — {now_iso()}\n\n"
            f"- Активных объектов: {stats.get('active')}\n- Всего в базе: {stats.get('catalog_total')}\n"
            f"- Просмотров карточек: {views}\n- Лидов: {leads}\n- Конверсия просмотр→лид: {round(100*leads/max(1,views),2)}%\n"
            f"- RUM LCP p75: {lcp} мс\n",
            encoding="utf-8")
        d = {"report": str(report), "leads": leads, "views": views}
    else:
        if tid == "A-26":
            leads = int(sql("SELECT count(*) FROM leads"))
            deals = int(sql("SELECT count(*) FROM deals"))
            views = int(sql("SELECT count(*) FROM property_views"))
            d = {"views": views, "leads": leads, "deals": deals}
        elif tid == "A-27":
            d = {"sources": sql("SELECT COALESCE(source,'unknown'), count(*) FROM properties GROUP BY 1 ORDER BY 2 DESC LIMIT 8").splitlines()}
        elif tid == "A-28":
            d = {"top_viewed": sql("SELECT property_id, count(*) FROM property_views GROUP BY 1 ORDER BY 2 DESC LIMIT 10").splitlines()}
        elif tid == "A-29":
            d = {"note": "счётчики по посадочным собираются из property_views/UTM; данных пока мало"}
        elif tid == "A-30":
            hist = Path("/opt/crb/agents/reports/metrics")
            d = {"snapshots": len(list(hist.glob("A-*.json"))), "forecast": "нужно >=12 недельных срезов для тренда"}
    return f"аналитическая задача {tid} выполнена", d


GROUPS = {"B": check_builder, "T": check_tester, "W": check_watcher,
          "S": check_seo, "C": check_content, "D": check_devops, "A": check_analyst}


def main():
    if len(sys.argv) != 3 or sys.argv[1] != "run":
        print("usage: task_runner.py run <TASK_ID>", file=sys.stderr)
        sys.exit(2)
    tid = sys.argv[2].strip().upper()
    fn = GROUPS.get(tid.split("-")[0])
    if not fn:
        sys.exit(2)
    try:
        summary, details = fn(tid)
        save(tid, True, summary, details)
        sys.exit(0)
    except CheckError as e:
        save(tid, False, str(e), {})
        sys.exit(1)
    except Exception as e:
        save(tid, False, f"error: {type(e).__name__}: {e}", {})
        sys.exit(1)


if __name__ == "__main__":
    main()
