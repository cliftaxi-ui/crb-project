// A-03 — unit-тесты защиты AI-оценки ставки от мусорных процентов.
// Логика соответствует guard в frontend-next/src/app/property/[id]/page.tsx.
import test from "node:test";
import assert from "node:assert/strict";

function shouldShowDelta(fr, pricePerM2) {
  if (!fr?.ok || !fr.fair_ppm2 || fr.fair_ppm2 <= 0) return false;
  const ppm2Now = Number(pricePerM2) || 0;
  const priceKnown = ppm2Now >= 50 && ppm2Now <= 5000;
  const delta = fr.delta_pct ?? 0;
  return priceKnown && Math.abs(delta) > 5 && Math.abs(delta) <= 80;
}

test("скрывает дельту при отсутствии цены (null/undefined/0/по запросу)", () => {
  const fr = { ok: true, fair_ppm2: 900, delta_pct: 14369 };
  for (const v of [null, undefined, 0, -10, NaN, "по запросу"]) {
    assert.equal(shouldShowDelta(fr, v), false, String(v));
  }
});

test("скрывает аномальные дельты (>80% или <=5%) и отсутствующую оценку", () => {
  assert.equal(shouldShowDelta({ ok: true, fair_ppm2: 900, delta_pct: 14369 }, 900), false);
  assert.equal(shouldShowDelta({ ok: true, fair_ppm2: 900, delta_pct: -95 }, 900), false);
  assert.equal(shouldShowDelta({ ok: true, fair_ppm2: 900, delta_pct: 2 }, 900), false);
  assert.equal(shouldShowDelta({ ok: false, fair_ppm2: 900, delta_pct: 20 }, 900), false);
  assert.equal(shouldShowDelta({ ok: true, fair_ppm2: 0, delta_pct: 20 }, 900), false);
});

test("показывает корректную дельту при валидных данных", () => {
  assert.equal(shouldShowDelta({ ok: true, fair_ppm2: 1000, delta_pct: -12 }, 880), true);
  assert.equal(shouldShowDelta({ ok: true, fair_ppm2: 1000, delta_pct: 15 }, 1150), true);
});
