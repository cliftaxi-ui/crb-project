"""
Конфигурация парсера Авито

Регионы поиска:
- Красногорск, Нахабино, Дедовск, Митино, Тушино (С/Ю)
- Зеленоград, Солнечногорск, Брёхово, Юрлово, Истра, Химки, Светлые горы
+ 5 км от границ указанных районов
"""

# Регионы поиска (названия районов для поиска на Avito)
REGIONS = [
    "Красногорск",
    "Нахабино",
    "Дедовск",
    "Митино",
    "Тушино",  # Северное и Южное Тушино
    "Зеленоград",
    "Солнечногорск",
    "Брёхово",
    "Юрлово",
    "Истра",
    "Химки",
    "Светлые горы",
]

# Минимальная площадь объекта в квадратных метрах
MIN_AREA = 200

# Максимальное количество страниц для парсинга (чтобы не перегружать)
MAX_PAGES = 10

# Таймаут между запросами в секундах (чтобы не блокировали)
REQUEST_DELAY = 1.5

# Список User-Agent для ротации
USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 (X11; Linux x86_64; rv:109.0) Gecko/20100101 Firefox/121.0",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0",
]

# URL шаблон поиска Avito
# Добавляем ?s=100 для сортировки по дате (сначала новые)
AVITO_URL_TEMPLATE = (
    "https://www.avito.ru/{region}/predlozheniya_uslug/kupit/sklady_i_proizvodstvo"
    "?pmin={min_area}"
    "&s=100"
)

# Таймаут запроса в секундах
REQUEST_TIMEOUT = 15
