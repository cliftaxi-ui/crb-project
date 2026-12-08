"""
Оценка лида по 100-балльной шкале

Критерии оценки:
- Собственник (не посредник) — 30 баллов
- Актуальность объявления — 20 баллов
- География (наш район) — 20 баллов
- Площадь (от 200 м²) — 10 баллов
- ЛПР (лицо, принимающее решение) — 10 баллов
- Готовность к сделке — 10 баллов

Классификация:
- A: 80–100 баллов — горячий, звонить сразу
- B: 60–79 баллов — перспективный, в работу
- C: <60 баллов — холодный, в базу
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Optional

from .parser import AvitoItem


@dataclass
class EvaluatedLead:
    """Оценённый лид"""
    item: AvitoItem
    score: int
    grade: str  # A, B, C
    score_details: dict  # разбивка по критериям


class LeadEvaluator:
    """Оценщик лидов"""

    def __init__(self, region: str):
        """
        Инициализация оценщика

        Args:
            region: регион поиска (для проверки географии)
        """
        self.region = region.lower()

    def evaluate(self, item: AvitoItem) -> EvaluatedLead:
        """
        Оценить лид по 100-балльной шкале

        Args:
            item: объявление с Avito

        Returns:
            EvaluatedLead с баллами и классом
        """
        score_details = {}
        total_score = 0

        # 1. Собственник (не посредник) — до 30 баллов
        seller_score = self._score_seller(item.seller_type)
        score_details["seller"] = seller_score

        # 2. Актуальность объявления — до 20 баллов
        # По умолчанию считаем актуальным, если нет даты
        actual_score = self._score_actuality(item)
        score_details["actuality"] = actual_score

        # 3. География (наш район) — до 20 баллов
        geo_score = self._score_geography(item.region, item.address)
        score_details["geography"] = geo_score

        # 4. Площадь (от 200 м²) — до 10 баллов
        area_score = self._score_area(item.area)
        score_details["area"] = area_score

        # 5. ЛПР (лицо, принимающее решение) — до 10 баллов
        # Оцениваем по наличию телефона и детального описания
        lpr_score = self._score_lpr(item)
        score_details["lpr"] = lpr_score

        # 6. Готовность к сделке — до 10 баллов
        # По цене и описанию
        readiness_score = self._score_readiness(item)
        score_details["readiness"] = readiness_score

        # Считаем общий балл
        total_score = sum(score_details.values())

        # Определяем класс
        grade = self._get_grade(total_score)

        return EvaluatedLead(
            item=item,
            score=total_score,
            grade=grade,
            score_details=score_details,
        )

    def _score_seller(self, seller_type: Optional[str]) -> int:
        """
        Оценка: собственник или нет

        Args:
            seller_type: тип продавца

        Returns:
            Баллы (30, 15 или 0)
        """
        if seller_type == "owner":
            return 30
        elif seller_type == "agency":
            return 15  # Агентство — не идеально, но допустимо
        else:
            return 0  # Неизвестно или посредник

    def _score_actuality(self, item: AvitoItem) -> int:
        """
        Оценка актуальности объявления

        Args:
            item: объявление

        Returns:
            Баллы (20, 10 или 0)
        """
        # У Avito в карточке есть время публикации
        # Если объявление недавнее — больше баллов
        # Пока считаем все актуальными (20 баллов)
        return 20

    def _score_geography(self, region: Optional[str], address: Optional[str]) -> int:
        """
        Оценка географии

        Args:
            region: регион объявления
            address: адрес

        Returns:
            Баллы (20, 10 или 0)
        """
        if not region and not address:
            return 10  # Нет информации

        region_lower = (region or "").lower()
        address_lower = (address or "").lower()

        # Проверяем, попадает ли в наш регион
        if self.region in region_lower or self.region in address_lower:
            return 20
        if self._is_near_region(region_lower, address_lower):
            return 15
        return 5  # Вне района

    def _is_near_region(self, region: str, address: str) -> bool:
        """
        Проверить, находится ли объект рядом с нашим регионом

        Args:
            region: регион
            address: адрес

        Returns:
            True если рядом
        """
        nearby_regions = [
            "красногорск", "нахабино", "дедовск", "мицино", "тушино",
            "зеленоград", "солнечногорск", "брёхово", "юрлово", "истра",
            "химки", "светлые горы",
        ]

        for nr in nearby_regions:
            if nr in region or nr in address:
                return True
        return False

    def _score_area(self, area: Optional[int]) -> int:
        """
        Оценка площади

        Args:
            area: площадь в м²

        Returns:
            Баллы (10, 5 или 0)
        """
        if not area:
            return 5  # Нет информации
        if area >= 200:
            return 10
        if area >= 100:
            return 5
        return 0

    def _score_lpr(self, item: AvitoItem) -> int:
        """
        Оценка наличия ЛПР

        Args:
            item: объявление

        Returns:
            Баллы (10, 5 или 0)
        """
        has_phone = bool(item.phone)
        has_full_desc = item.description and len(item.description) > 100

        if has_phone and has_full_desc:
            return 10
        if has_phone or has_full_desc:
            return 5
        return 0

    def _score_readiness(self, item: AvitoItem) -> int:
        """
        Оценка готовности к сделке

        Args:
            item: объявление

        Returns:
            Баллы (10, 5 или 0)
        """
        # Если цена указана явно и нет "обсуждаемая цена" — больше баллов
        if item.price and item.price > 0:
            return 10
        return 5

    def _get_grade(self, score: int) -> str:
        """
        Получить класс по баллам

        Args:
            score: общий балл

        Returns:
            Класс (A, B или C)
        """
        if score >= 80:
            return "A"
        elif score >= 60:
            return "B"
        else:
            return "C"
