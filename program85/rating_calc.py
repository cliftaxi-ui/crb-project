#!/usr/bin/env python3
"""Версионированный калькулятор рейтинга сайта (P01-01).

20 критериев × 0..10 → итог = сумма / 2 (максимум 100).
Жёсткие стоп-условия 85+: безопасность, доступность, скорость, каталог >= 8;
нет критических блокеров (потеря заявок, невосстановленный бэкап и т.д.).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone

CRITERIA = [
    "design", "speed", "catalog", "filters", "map", "mobile", "seo", "meta",
    "schema_org", "copy", "cases", "reviews", "faq", "blog", "market_analytics",
    "tools", "favorites_lk", "compare", "accessibility", "security",
]
HARD_MIN_85 = ("security", "accessibility", "speed", "catalog")
STOP_BLOCKERS = (
    "critical_vulnerability", "lead_loss", "mobile_lead_broken", "mass_404",
    "backup_not_restorable", "missing_consents",
)

TARGET_85 = {
    "design": 9, "speed": 9, "catalog": 8, "filters": 9, "map": 8, "mobile": 9,
    "seo": 8, "meta": 8, "schema_org": 9, "copy": 8, "cases": 8, "reviews": 8,
    "faq": 8, "blog": 8, "market_analytics": 8, "tools": 9, "favorites_lk": 9,
    "compare": 9, "accessibility": 9, "security": 9,
}


def evaluate(scores: dict[str, int], blockers: list[str] | None = None,
             evidence: dict[str, str] | None = None) -> dict:
    if set(scores) != set(CRITERIA):
        missing = sorted(set(CRITERIA) - set(scores))
        unknown = sorted(set(scores) - set(CRITERIA))
        raise ValueError(f"criteria mismatch: missing={missing} unknown={unknown}")
    for k, v in scores.items():
        if isinstance(v, bool) or not isinstance(v, int) or not 0 <= v <= 10:
            raise ValueError(f"score {k}={v!r} must be int 0..10")
    blockers = blockers or []
    unknown_blockers = set(blockers) - set(STOP_BLOCKERS)
    if unknown_blockers:
        raise ValueError(f"unknown blockers: {sorted(unknown_blockers)}")
    total = sum(scores.values())
    rating = round(total / 2, 1)
    hard_low = [k for k in HARD_MIN_85 if scores[k] < 8]
    eligible_85 = rating >= 85 and not hard_low and not blockers
    payload = {
        "version": 1,
        "assessed_at": datetime.now(timezone.utc).isoformat(),
        "scores": scores,
        "sum": total,
        "rating": rating,
        "target_85": 85,
        "hard_min_failures": hard_low,
        "stop_blockers": blockers,
        "eligible_85": eligible_85,
        "evidence_missing": sorted(k for k in CRITERIA if not (evidence or {}).get(k)),
    }
    payload["sha256"] = hashlib.sha256(
        json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()[:16]
    return payload


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--scores", help="JSON-файл с оценками 0..10 по 20 критериям")
    ap.add_argument("--target-demo", action="store_true", help="Проверить целевую матрицу 85")
    args = ap.parse_args()
    if args.target_demo:
        print(json.dumps(evaluate(TARGET_85), ensure_ascii=False, indent=2))
    elif args.scores:
        print(json.dumps(evaluate(json.load(open(args.scores))), ensure_ascii=False, indent=2))
    else:
        ap.error("нужен --scores или --target-demo")
