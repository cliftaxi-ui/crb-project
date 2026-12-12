# Волна 3 — журнал изменений (12.12.2026)

1. P10-04: Идемпотентность POST /api/leads
   - Колонка leads.idempotency_key (unique partial index), защита от гонки 23505.
   - Next /api/leads пропускает повторную запись в PHP и скоринг при duplicate:true.
   - lead-request-form.tsx генерирует устойчивый ключ на время жизни формы.
   - Тест: 1-й POST → 201, 2-й → 200 {duplicate:true, тот же id}.
2. P07-09 / P14-07: Доступность /catalog-pro
   - aria-live="polite" на счётчике результатов.
   - Модалка метро: role=dialog, aria-modal, focus trap, Escape, возврат фокуса на кнопку.
   - Клавиатурный выбор станций (Enter/Пробел).
   - Исправлена ошибка инициализации fetch('/api/objects/meta').json() без await.
3. P08-08 / P09-02: Подтверждено тестами
   - Бейдж verified выдаётся только при owner_confidence >= 0.9.
   - Гостевое избранное сохраняется после reload и отображается на /favorites.
4. Регрессия: 7/7 smoke, 0 ошибок, p95 = 118.7 мс.
