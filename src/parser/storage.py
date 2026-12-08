"""
Сохранение и загрузка данных

Методы:
- save_items(): сохранить объявления в JSON
- load_items(): загрузить объявления из JSON
- is_duplicate(): проверить, есть ли объявление уже в базе
"""

import json
import os
from datetime import datetime
from pathlib import Path
from typing import Optional

from .parser import AvitoItem


class Storage:
    """Хранилище объявлений (JSON-файлы)"""

    def __init__(self, data_dir: str = "data"):
        """
        Инициализация хранилища

        Args:
            data_dir: папка для сохранения данных
        """
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(exist_ok=True)

        # Путь к файлу с объявлениями
        self.items_file = self.data_dir / "items.json"
        self.items_file.touch(exist_ok=True)

    def save_items(self, items: list[AvitoItem], region: str) -> int:
        """
        Сохранить объявления в JSON

        Args:
            items: список объявленных объектов
            region: название региона

        Returns:
            Количество новых записей
        """
        # Загружаем старые данные
        existing = self._load_existing()

        # Считаем новые
        new_count = 0

        for item in items:
            item_id = item.id
            if item_id not in existing:
                existing[item_id] = self._item_to_dict(item, region)
                new_count += 1

        # Добавляем метаданные
        metadata = {
            "last_update": datetime.now().isoformat(),
            "region": region,
            "total_count": len(existing),
        }

        # Сохраняем
        data = {
            "metadata": metadata,
            "items": existing,
        }

        with open(self.items_file, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)

        return new_count

    def _load_existing(self) -> dict:
        """Загрузить существующие объявления"""
        if not self.items_file.exists():
            return {}

        try:
            with open(self.items_file, "r", encoding="utf-8") as f:
                data = json.load(f)
                return data.get("items", {})
        except (json.JSONDecodeError, IOError):
            return {}

    def _item_to_dict(self, item: AvitoItem, region: str) -> dict:
        """Преобразовать AvitoItem в словарь"""
        return {
            "id": item.id,
            "title": item.title,
            "price": item.price,
            "area": item.area,
            "region": region,
            "address": item.address,
            "url": item.url,
            "seller_type": item.seller_type,
            "phone": item.phone,
            "description": item.description,
            "images_count": item.images_count,
            "saved_at": datetime.now().isoformat(),
        }

    def is_duplicate(self, item_id: str) -> bool:
        """
        Проверить, есть ли объявление уже в базе

        Args:
            item_id: ID объявления

        Returns:
            True если дубликат
        """
        existing = self._load_existing()
        return item_id in existing

    def get_all_items(self) -> list[dict]:
        """Получить все сохранённые объявления"""
        existing = self._load_existing()
        return list(existing.values())

    def clear_old(self, days: int = 30):
        """
        Удалить объявления старше N дней

        Args:
            days: количество дней
        """
        existing = self._load_existing()
        now = datetime.now()
        removed = 0

        for item_id, item_data in list(existing.items()):
            saved_at = item_data.get("saved_at", "")
            if saved_at:
                saved_date = datetime.fromisoformat(saved_at)
                diff = (now - saved_date).days
                if diff > days:
                    del existing[item_id]
                    removed += 1

        # Сохраняем обратно
        if removed > 0:
            metadata = {
                "last_update": now.isoformat(),
                "cleared_count": removed,
            }
            data = {
                "metadata": metadata,
                "items": existing,
            }
            with open(self.items_file, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
