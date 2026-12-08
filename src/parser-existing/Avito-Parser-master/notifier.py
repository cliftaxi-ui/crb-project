"""Уведомления в Telegram при A-лиде (80+ баллов)."""

from __future__ import annotations

import os
from typing import Any

import requests


def send_notification(token: str, chat_id: str, message: str) -> bool:
    """Отправляет сообщение в Telegram."""
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    data = {"chat_id": chat_id, "text": message, "parse_mode": "HTML"}
    try:
        response = requests.post(url, data=data, timeout=15)
        return response.status_code == 200
    except requests.RequestException as exc:
        print(f"Telegram error: {exc}")
        return False


def notify_lead(lead: dict[str, Any], score: int) -> bool:
    """Уведомляет о новом лиде A-класса. Молча пропускает, если не настроен."""
    token = os.getenv("TELEGRAM_BOT_TOKEN")
    chat_id = os.getenv("TELEGRAM_CHAT_ID")
    if not token or not chat_id:
        print("Telegram не настроен (TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID), пропускаем уведомление")
        return False

    address = lead.get("address") or lead.get("location") or "Адрес не указан"
    description = (lead.get("description") or "")[:200]
    message = (
        "🔥 <b>Новый лид A-класса!</b>\n\n"
        f"📍 {address}\n"
        f"📐 Площадь: {lead.get('area') or lead.get('area_sqm') or '?'} м²\n"
        f"💰 Цена: {lead.get('price') or '?'} ₽\n"
        f"⭐ Оценка: {score}/100\n\n"
        f"{description}...\n\n"
        f"🔗 {lead.get('url') or lead.get('source_url') or ''}"
    )
    return send_notification(token, chat_id, message)
