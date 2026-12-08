"""
Клиент для работы с Avito

Методы:
- get(): выполнить GET-запрос с ротацией User-Agent
- get_html(): получить HTML страницы
- close(): закрыть сессию
"""

import random
import time
from typing import Optional

import requests

from .config import USER_AGENTS, REQUEST_DELAY, REQUEST_TIMEOUT


class AvitoClient:
    """Клиент для запросов к Avito с ротацией User-Agent"""

    def __init__(self):
        """Инициализация сессии"""
        self.session = requests.Session()
        self.current_agent_index = 0

    def _get_random_user_agent(self) -> str:
        """Получить случайный User-Agent из списка"""
        return random.choice(USER_AGENTS)

    def get(self, url: str, params: Optional[dict] = None) -> Optional[requests.Response]:
        """
        Выполнить GET-запрос с ротацией User-Agent

        Args:
            url: URL для запроса
            params: параметры запроса

        Returns:
            Response объект или None при ошибке
        """
        try:
            # Устанавливаем случайный User-Agent
            self.session.headers.update({
                "User-Agent": self._get_random_user_agent(),
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
                "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
                "Accept-Encoding": "gzip, deflate, br",
                "Connection": "keep-alive",
                "Referer": "https://www.avito.ru/",
            })

            # Выполняем запрос
            response = self.session.get(
                url,
                params=params,
                timeout=REQUEST_TIMEOUT,
            )

            # Ждём перед следующим запросом
            time.sleep(REQUEST_DELAY)

            return response

        except requests.RequestException as e:
            print(f"Ошибка запроса к {url}: {e}")
            return None

    def get_html(self, url: str, params: Optional[dict] = None) -> Optional[str]:
        """
        Получить HTML страницы

        Args:
            url: URL для запроса
            params: параметры запроса

        Returns:
            HTML текст или None при ошибке
        """
        response = self.get(url, params)
        if response and response.status_code == 200:
            return response.text
        return None

    def close(self):
        """Закрыть сессию"""
        if self.session:
            self.session.close()
