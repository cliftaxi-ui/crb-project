"""
Уведомления в Telegram

Методы:
- send_telegram_message(): отправить сообщение в Telegram
- notify_lead(): уведомить о новом лидом
"""

import os
from typing import Optional

import requests

from .evaluator import EvaluatedLead


class TelegramNotifier:
    """Уведомления в Telegram"""

    def __init__(self, bot_token: Optional[str] = None, chat_id: Optional[str] = None):
        """
        Инициализация уведомлений

        Args:
            bot_token: токен бота (или читается из TELEGRAM_BOT_TOKEN)
            chat_id: ID чата (или читается из TELEGRAM_CHAT_ID)
        """
        self.bot_token = bot_token or os.getenv("TELEGRAM_BOT_TOKEN")
        self.chat_id = chat_id or os.getenv("TELEGRAM_CHAT_ID")

        self.enabled = bool(self.bot_token and self.chat_id)

    def send_message(self, text: str) -> bool:
        """
        Отправить сообщение в Telegram

        Args:
            text: текст сообщения

        Returns:
            True если отправлено, False при ошибке
        """
        if not self.enabled:
            print(f"[Telegram] Отправка отключена: {text[:50]}...")
            return False

        url = f"https://api.telegram.org/bot{self.bot_token}/sendMessage"

        payload = {
            "chat_id": self.chat_id,
            "text": text,
            "parse_mode": "HTML",
        }

        try:
            response = requests.post(url, json=payload, timeout=10)
            if response.status_code == 200:
                return True
            else:
                print(f"[Telegram] Ошибка отправки: {response.text}")
                return False
        except requests.RequestException as e:
            print(f"[Telegram] Исключение при отправке: {e}")
            return False

    def notify_lead(self, lead: EvaluatedLead) -> bool:
        """
        Уведомить о новом лидом (только A-класс)

        Args:
            lead: оценённый лид

        Returns:
            True если отправлено, False при ошибке
        """
        # Уведомляем только о A-лидах
        if lead.grade != "A":
            return False

        if not self.enabled:
            print(f"[Telegram] Пропущен A-лид (уведомления отключены)")
            return False

        # Формируем сообщение
        title = lead.item.title
        price = lead.item.price
        area = lead.item.area or "не указано"
        region = lead.item.region or "не указано"
        url = lead.item.url or "не указано"
        score = lead.score
        seller = lead.item.seller_type or "неизвестно"

        message = (
            f"<b>🎉 Новый A-ЛИД!</b>\n\n"
            f"<b>{title}</b>\n\n"
            f"💰 Цена: {price:,} ₽\n"
            f"📐 Площадь: {area} м²\n"
            f"📍 Регион: {region}\n"
            f"👤 Продавец: {seller}\n\n"
            f"📊 Оценка: <b>{score}</b> баллов\n\n"
            f"<a href='{url}'>👉 Ссылка на объявление</a>"
        )

        return self.send_message(message)

    def notify_summary(self, total_items: int, a_leads: int, b_leads: int, c_leads: int) -> bool:
        """
        Отправить ежедневный отчёт

        Args:
            total_items: всего найдено объявлений
            a_leads: A-лидов
            b_leads: B-лидов
            c_leads: C-лидов

        Returns:
            True если отправлено, False при ошибке
        """
        if not self.enabled:
            return False

        message = (
            f"<b>📊 Ежедневный отчёт парсера</b>\n\n"
            f"🔍 Всего найдено: {total_items}\n"
            f"🔥 A-лиды: {a_leads}\n"
            f"📈 B-лиды: {b_leads}\n"
            f"❄️ C-лиды: {c_leads}"
        )

        return self.send_message(message)
