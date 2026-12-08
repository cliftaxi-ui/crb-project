"""Оценка лида по 100-балльной шкале (критерии из ТЗ и context/03-business.md)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

REGIONS = (
    "красногорск", "нахабино", "дедовск", "митино", "тушино",
    "зеленоград", "солнечногорск", "брехово", "брёхово", "юрлово",
    "истра", "химки", "светлые горы",
)

OWNER_MARKERS = (
    "собственник", "собственный", "от собственника", "собственности",
    "принадлежит нам", "наш объект", "наша площадь", "без комиссии",
    "прямая аренда", "прямая продажа",
)

AGENT_MARKERS = (
    "агентство", "посредник", "комиссия", "брокер", "агент",
    "представитель собственника", "по договору оказания услуг",
)

DECISION_MAKER_MARKERS = (
    "директор", "управляющий", "собственник бизнеса", "генеральный",
    "главный инженер", "коммерческий директор",
)

READY_MARKERS = (
    "готовы к показу", "свободно", "сдаётся сразу", "сдается сразу",
    "свободно с", "окупаемость", "готов к заселению", "готово к заселению",
    "торг уместен", "быстрый выход на сделку", "срочно",
)


def _text(ad: dict[str, Any]) -> str:
    return " ".join(
        str(ad.get(key) or "") for key in ("title", "description", "address", "location")
    ).lower()


def _parse_date(value: Any) -> datetime | None:
    """Дата публикации из полей Авито (time/дата в мс или ISO-строка)."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        ts = float(value)
        if ts > 10**12:  # миллисекунды
            ts /= 1000.0
        try:
            return datetime.fromtimestamp(ts, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    if isinstance(value, str):
        for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%d"):
            try:
                return datetime.strptime(value[:19], fmt).replace(tzinfo=timezone.utc)
            except ValueError:
                continue
    return None


def _find_date(ad: dict[str, Any]) -> datetime | None:
    for key in ("publishedAt", "published_at", "date", "time", "creationDate", "created_at"):
        dt = _parse_date(ad.get(key))
        if dt:
            return dt
    for key in ("iva", "contacts"):
        block = ad.get(key)
        if isinstance(block, dict):
            for sub in ("publishedAt", "date", "time"):
                dt = _parse_date(block.get(sub))
                if dt:
                    return dt
    return None


def score_lead(ad: dict[str, Any]) -> tuple[int, list[str]]:
    """Возвращает (баллы 0-100, список применённых критериев)."""
    score = 0
    reasons: list[str] = []
    text = _text(ad)

    owner = any(m in text for m in OWNER_MARKERS)
    agent = any(m in text for m in AGENT_MARKERS)
    if owner and not agent:
        score += 30
        reasons.append("собственник: +30")

    published = _find_date(ad)
    if published is None:
        score += 10  # даты нет — нейтрально, частичные баллы за актуальность
        reasons.append("актуальность: +10 (дата неизвестна)")
    else:
        age_days = (datetime.now(timezone.utc) - published).days
        if age_days <= 3:
            score += 20
            reasons.append("актуальность: +20 (≤3 дней)")
        elif age_days <= 7:
            score += 15
            reasons.append("актуальность: +15 (≤7 дней)")
        elif age_days <= 14:
            score += 10
            reasons.append("актуальность: +10 (≤14 дней)")
        elif age_days <= 30:
            score += 5
            reasons.append("актуальность: +5 (≤30 дней)")

    if any(region in text for region in REGIONS):
        score += 20
        reasons.append("география: +20")

    area = ad.get("area") or ad.get("area_sqm") or 0
    try:
        area = float(area)
    except (TypeError, ValueError):
        area = 0
    if area >= 200:
        score += 10
        reasons.append("площадь ≥200 м²: +10")

    if any(m in text for m in DECISION_MAKER_MARKERS) or (owner and agent is False):
        score += 10
        reasons.append("ЛПР: +10")

    if any(m in text for m in READY_MARKERS):
        score += 10
        reasons.append("готовность к сделке: +10")

    return min(score, 100), reasons


def classify(score: int) -> str:
    if score >= 80:
        return "A"
    if score >= 60:
        return "B"
    return "C"


def evaluate_lead(ad: dict[str, Any]) -> dict[str, Any]:
    """Полная оценка объявления: баллы, класс и основания."""
    score, reasons = score_lead(ad)
    return {"score": score, "grade": classify(score), "reasons": reasons}
