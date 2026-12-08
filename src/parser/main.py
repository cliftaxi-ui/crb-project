"""
Точка входа в парсер Авито

Использование:
    python main.py          # Запустить парсинг всех регионов
    python main.py --once   # Запустить один раз без цикла
"""

import argparse
import time
from pathlib import Path

from .config import REGIONS, MIN_AREA
from .client import AvitoClient
from .parser import AvitoParser
from .evaluator import LeadEvaluator
from .storage import Storage
from .notifier import TelegramNotifier


def parse_region(parser: AvitoParser, evaluator: LeadEvaluator, storage: Storage, region: str):
    """
    Парсить один регион и сохранить результаты

    Args:
        parser: парсер Avito
        evaluator: оценщик лидов
        storage: хранилище
        region: название региона
    """
    print(f"\n{'='*50}")
    print(f"Парсим регион: {region}")
    print(f"{'='*50}\n")

    # Парсим объявления
    items = parser.parse_region(region)

    if not items:
        print(f"Ничего не найдено в {region}")
        return

    print(f"Найдено {len(items)} объявлений")

    # Оцениваем каждый лид
    a_leads = []
    b_leads = []
    c_leads = []

    for item in items:
        evaluation = evaluator.evaluate(item)

        if evaluation.grade == "A":
            a_leads.append(evaluation)
        elif evaluation.grade == "B":
            b_leads.append(evaluation)
        else:
            c_leads.append(evaluation)

    # Сохраняем в JSON
    new_count = storage.save_items(items, region)
    print(f"Сохранено {new_count} новых записей")

    # Выводим статистику
    print(f"\nРезультаты в {region}:")
    print(f"  A-лидов (горячие): {len(a_leads)}")
    print(f"  B-лидов (перспективные): {len(b_leads)}")
    print(f"  C-лидов (холодные): {len(c_leads)}")

    return a_leads, b_leads, c_leads


def main(dry_run: bool = False):
    """
    Основная функция парсинга

    Args:
        dry_run: если True, не сохраняет данные (тестовый запуск)
    """
    print("=" * 50)
    print("Запуск парсера Авито")
    print("=" * 50)
    print(f"Регионы: {', '.join(REGIONS)}")
    print(f"Минимальная площадь: {MIN_AREA} м² (из конфига)")
    print()

    # Инициализация компонентов
    client = AvitoClient()
    parser = AvitoParser()
    storage = Storage("data")

    # Инициализация уведомлений (читаем из переменных окружения)
    notifier = TelegramNotifier()

    # Начинаем парсинг
    all_a_leads = []
    all_b_leads = []
    all_c_leads = []
    total_items = 0

    for region in REGIONS:
        try:
            evaluator = LeadEvaluator(region)
            result = parse_region(parser, evaluator, storage, region)
            if result:
                a_leads, b_leads, c_leads = result
                all_a_leads.extend(a_leads)
                all_b_leads.extend(b_leads)
                all_c_leads.extend(c_leads)
                total_items += len(a_leads) + len(b_leads) + len(c_leads)
        except Exception as e:
            print(f"Ошибка при парсинге {region}: {e}")
            continue

        # Задержка между регионами
        if not dry_run:
            time.sleep(5)

    # Закрываем соединение
    parser.close()
    client.close()

    # Выводим итоговую статистику
    print("\n" + "=" * 50)
    print("ИТОГОВАЯ СТАТИСТИКА")
    print("=" * 50)
    print(f"Всего найдено объявлений: {total_items}")
    print(f"  A-лидов: {len(all_a_leads)}")
    print(f"  B-лидов: {len(all_b_leads)}")
    print(f"  C-лидов: {len(all_c_leads)}")

    # Отправляем уведомление в Telegram
    notifier.notify_summary(total_items, len(all_a_leads), len(all_b_leads), len(all_c_leads))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Парсер Авито")
    parser.add_argument("--once", action="store_true", help="Запустить один раз без цикла")

    args = parser.parse_args()

    main(dry_run=args.once)
