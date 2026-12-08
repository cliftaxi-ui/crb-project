"""
Парсер объявлений с Avito

Методы:
- parse_list_page(): спарсить одну страницу со списком объявлений
- parse_item(): получить детали одного объявления
- parse_region(): спарсить все объявления по региону
"""

import json
import time
from dataclasses import dataclass
from typing import Optional

from bs4 import BeautifulSoup

from .client import AvitoClient
from .config import REGIONS, MAX_PAGES, MIN_AREA, AVITO_URL_TEMPLATE


@dataclass
class AvitoItem:
    """Объявление с Avito"""
    id: str
    title: str
    price: int
    area: Optional[int] = None
    region: Optional[str] = None
    address: Optional[str] = None
    url: Optional[str] = None
    seller_type: Optional[str] = None  # собственник, агентство, посредник
    phone: Optional[str] = None
    description: Optional[str] = None
    images_count: int = 0


class AvitoParser:
    """Парсер объявлений Avito"""

    def __init__(self):
        """Инициализация парсера"""
        self.client = AvitoClient()

    def parse_list_page(self, html: str, region: str) -> list[AvitoItem]:
        """
        Спарсить список объявлений со страницы

        Args:
            html: HTML текст страницы
            region: название региона

        Returns:
            Список объявленных объектов
        """
        items = []
        soup = BeautifulSoup(html, "html.parser")

        # Найдём все карточки объявлений
        # На Avito карточки имеют класс 'iva-item-content'
        item_cards = soup.find_all("div", class_="iva-item-content")

        for card in item_cards:
            item = self._parse_card(card, region)
            if item:
                items.append(item)

        return items

    def _parse_card(self, card, region: str) -> Optional[AvitoItem]:
        """
        Распарсить одну карточку объявления

        Args:
            card: HTML элемент карточки
            region: название региона

        Returns:
            Объект AvitoItem или None если не удалось распарсить
        """
        try:
            # ID объявления из data-attribute
            item_id = card.get("data-id", "")

            # Заголовок
            title_tag = card.find("h3", class_="iva-item-title")
            if not title_tag:
                return None
            title = title_tag.get_text(strip=True)

            # Цена
            price_tag = card.find("span", {"data-marker": "price-value"})
            price = 0
            if price_tag:
                price_text = price_tag.get_text(strip=True).replace("₽", "").replace(" ", "").strip()
                try:
                    price = int(price_text) if price_text else 0
                except ValueError:
                    price = 0

            # Ссылка на объявление
            link_tag = title_tag.find("a")
            url = None
            if link_tag and link_tag.get("href"):
                url = f"https://www.avito.ru{link_tag['href']}"

            # Площадь и другие характеристики
            # На Avito в 'iva-item-description' находятся параметры
            description_block = card.find("div", class_="iva-item-description")
            area = None
            if description_block:
                desc_text = description_block.get_text(strip=True)
                # Ищем площадь в тексте (например, "150 м²")
                import re
                area_match = re.search(r"(\d+)\s*м²", desc_text)
                if area_match:
                    area = int(area_match.group(1))

            # Тип продавца
            seller_tag = card.find("div", class_="iva-item-seller-info")
            seller_type = self._detect_seller_type(card)

            return AvitoItem(
                id=item_id,
                title=title,
                price=price,
                area=area,
                region=region,
                url=url,
                seller_type=seller_type,
            )

        except Exception as e:
            print(f"Ошибка парсинга карточки: {e}")
            return None

    def _detect_seller_type(self, card) -> str:
        """
        Определить тип продавца (собственник/посредник)

        Args:
            card: HTML элемент карточки

        Returns:
            'owner', 'agency', 'agent' или 'unknown'
        """
        text = card.get_text().lower()

        # Ключевые слова для агентств
        agency_keywords = ["агентство", "агент", "ип", "ооо", "зАО", "АО"]
        for kw in agency_keywords:
            if kw in text:
                return "agency"

        # Ключевые слова для собственников
        owner_keywords = ["собственник", "сам собственник", "без посредников"]
        for kw in owner_keywords:
            if kw in text:
                return "owner"

        return "unknown"

    def parse_item_details(self, html: str) -> dict:
        """
        Получить детали объявления (телефон, описание, контакты)

        Args:
            html: HTML текст страницы деталей

        Returns:
            Словарь с деталями
        """
        details = {
            "phone": None,
            "description": None,
            "address": None,
            "images_count": 0,
        }

        soup = BeautifulSoup(html, "html.parser")

        # Описание
        desc_tag = soup.find("div", {"data-marker": "item-view/item-description"})
        if desc_tag:
            details["description"] = desc_tag.get_text(strip=True)

        # Адрес
        addr_tag = soup.find("span", {"data-marker": "item-view/address"})
        if addr_tag:
            details["address"] = addr_tag.get_text(strip=True)

        # Количество фото
        images = soup.find_all("div", class_="item-image-frame")
        details["images_count"] = len(images)

        # Телефон (обычно скрыт, требует нажатия кнопки)
        # Пока ставим None, будет заполняться по нажатию
        phone_tag = soup.find("a", class_="button button-size_large button-width_full button-visual-button_link")
        if phone_tag:
            details["phone"] = phone_tag.get("href", "")

        return details

    def parse_region(self, region: str) -> list[AvitoItem]:
        """
        Спарсить все объявления по региону

        Args:
            region: название региона

        Returns:
            Список всех найденных объектов
        """
        all_items = []
        url = AVITO_URL_TEMPLATE.format(
            region=region.replace(" ", "_"),
            min_area=MIN_AREA
        )

        for page in range(1, MAX_PAGES + 1):
            # Добавляем номер страницы
            page_url = f"{url}&p={page}"

            print(f"Парсим страницу {page} для {region}...")

            html = self.client.get_html(page_url)
            if not html:
                break

            items = self.parse_list_page(html, region)

            if not items:
                # Если на странице нет объявлений, значит кончились
                break

            all_items.extend(items)

            # Небольшая задержка между страницами
            time.sleep(REQUEST_DELAY)

        return all_items

    def close(self):
        """Закрыть клиента"""
        self.client.close()
