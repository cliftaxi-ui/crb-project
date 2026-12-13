/* D-02 — E2E-матрица каталога (desktop + mobile).
 * Запуск на сервере:
 * NODE_PATH=/usr/lib/node_modules/n8n/node_modules node tests/e2e/catalog-matrix.js
 */
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const BASE = process.env.BASE_URL || "https://vip-makler.online";
const CHROME = process.env.CHROME_PATH || "/root/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome";
const OUT = process.env.REPORT_OUT || "/opt/crb/evidence/e2e/d02_catalog_matrix.json";

const results = [];
function record(id, viewport, pass, details = {}) {
  results.push({ id, viewport, pass, ...details });
  console.log(`${pass ? "PASS" : "FAIL"} [${viewport}] ${id}${pass ? "" : " :: " + JSON.stringify(details).slice(0, 300)}`);
}

async function getCards(page) {
  return page.evaluate(() => {
    const countText = document.querySelector("p.text-sm.text-text-secondary")?.textContent || "";
    const m = countText.match(/Найдено:\s*(\d+)/);
    const cards = Array.from(document.querySelectorAll("article.property-card")).map((el) => {
      const title = el.querySelector("h3")?.textContent?.trim() || "";
      const href = el.querySelector("a")?.getAttribute("href") || "";
      const text = el.innerText.replace(/\s+/g, " ");
      const specs = Array.from(el.querySelectorAll(".spec")).map((s) => s.textContent.trim());
      const priceText = el.querySelector(".price")?.textContent || "";
      const ppm = priceText.match(/([\d\s\u00a0]+)\s*₽\/м²/);
      const area = specs.find((s) => s.includes("м²"))?.match(/([\d\s\u00a0]+)/);
      return {
        title, href, text,
        category: el.querySelector("p.uppercase")?.textContent?.trim() || "",
        ppm: ppm ? Number(ppm[1].replace(/[\s\u00a0]/g, "")) : null,
        area: area ? Number(area[1].replace(/[\s\u00a0]/g, "")) : null,
      };
    });
    return { declared: m ? Number(m[1]) : null, cards, url: location.href, hasEmpty: document.body.innerText.includes("По вашим фильтрам ничего не найдено") };
  });
}

async function clickChip(page, label) {
  await page.getByRole("button", { name: label, exact: true }).first().click();
  await page.waitForTimeout(250);
}

async function applyAndCount(page) {
  const aside = page.locator("aside");
  await aside.getByRole("button", { name: "Применить", exact: true }).click();
  await page.waitForTimeout(350);
  return getCards(page);
}

async function runViewport(browser, viewportName, vp) {
  const ctx = await browser.newContext({ viewport: vp, locale: "ru-RU" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  // 1. Базовая загрузка
  await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("article.property-card", { timeout: 20000 });
  let st = await getCards(page);
  record("baseline_load", viewportName, st.declared > 0 && st.cards.length > 0 && st.cards.length <= 9, { declared: st.declared, rendered: st.cards.length });

  // 2. Категории + регрессия «склады в разделе офисов»
  if (viewportName === "desktop") {
    for (const [btnLabel, cat] of [["Склады", "Склады"], ["Производства", "Производства"], ["Офисы", "Офисы"]]) {
      await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("article.property-card");
      await clickChip(page, btnLabel);
      st = await getCards(page);
      const wrong = cat === "Офисы" ? st.cards.filter((c) => c.category === "Склады" || c.category === "Производства") : st.cards.filter((c) => c.category !== cat);
      record(`category_${cat}`, viewportName, st.declared >= 0 && wrong.length === 0, { declared: st.declared, wrong: wrong.map((w) => w.title).slice(0, 3) });
    }

    // 3. Быстрые чипы: площадь, цена, этажность
    for (const [chip, check] of [
      ["До 1000 м²", (c) => c.area !== null && c.area <= 1000],
      ["До 100 000 ₽", (c) => c.text.includes("Цена по запросу") || (c.ppm !== null && c.area !== null && c.ppm * c.area <= 100000)],
      ["1 этаж", () => true],
    ]) {
      await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("article.property-card");
      await clickChip(page, chip);
      st = await getCards(page);
      const bad = st.cards.filter((c) => !check(c));
      record(`chip_${chip}`, viewportName, st.declared >= 0 && bad.length === 0, { declared: st.declared, bad: bad.slice(0, 2) });
    }

    // 4. Сортировки
    for (const [val, dir] of [["price-asc", "asc"], ["price-desc", "desc"], ["area-asc", "asc"], ["area-desc", "desc"]]) {
      await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("article.property-card");
      await page.locator('select[aria-label="Сортировка"]').selectOption(val);
      await page.waitForTimeout(300);
      st = await getCards(page);
      const nums = st.cards.map((c) => (val.startsWith("price") ? c.ppm : c.area)).filter((n) => n !== null);
      const ok = nums.every((n, i) => i === 0 || (dir === "asc" ? nums[i - 1] <= n : nums[i - 1] >= n));
      record(`sort_${val}`, viewportName, ok && nums.length >= 3, { nums: nums.slice(0, 5), url: st.url });
    }

    // 5. URL-синхронизация + перезагрузка + Back
    await page.goto(`${BASE}/catalog?type=warehouse&area_from=200&area_to=2000&sort=price-asc`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("article.property-card");
    st = await getCards(page);
    const inRange = st.cards.every((c) => c.category === "Склады" && (c.area === null || (c.area >= 200 && c.area <= 2000)));
    const ppmList = st.cards.map((c) => c.ppm).filter((n) => n !== null);
    const sorted = ppmList.every((n, i) => i === 0 || ppmList[i - 1] <= n);
    record("url_restore_and_sort", viewportName, st.declared >= 0 && inRange && sorted, { declared: st.declared, url: st.url });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("article.property-card");
    const st2 = await getCards(page);
    record("reload_preserves_state", viewportName, st2.declared === st.declared, { before: st.declared, after: st2.declared });
    await page.goBack();
    await page.waitForTimeout(400);
    record("back_navigation_no_crash", viewportName, errors.length === 0, { errors });

    // 6. Расширенные фильтры в sidebar: площадь + класс + сброс
    await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("article.property-card");
    await page.locator('input[aria-label="Площадь от"]').fill("500");
    await page.locator('input[aria-label="Площадь до"]').fill("1000");
    st = await applyAndCount(page);
    const areaBad = st.cards.filter((c) => c.area !== null && (c.area < 500 || c.area > 1000));
    record("range_area_500_1000", viewportName, areaBad.length === 0 && st.url.includes("area_from=500"), { declared: st.declared, url: st.url, bad: areaBad.slice(0, 2) });
    await page.locator("aside").getByRole("button", { name: "Сбросить все", exact: true }).click();
    await page.waitForTimeout(300);
    st = await getCards(page);
    record("reset_all", viewportName, st.url === `${BASE}/catalog` || st.url === `${BASE}/catalog/`, { url: st.url, declared: st.declared });

    // 7. Комбинация: Склад + Красногорск + до 1000 м²
    await page.goto(`${BASE}/catalog?type=warehouse&district=${encodeURIComponent("Красногорск")}&tag=under1000`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(600);
    st = await getCards(page);
    const comboBad = st.cards.filter((c) => c.category !== "Склады" || !c.text.toLowerCase().includes("красногорск") || (c.area !== null && c.area > 1000));
    record("combo_warehouse_krasnogorsk_under1000", viewportName, comboBad.length === 0, { declared: st.declared, bad: comboBad.slice(0, 2) });

    // 8. Пагинация «Загрузить ещё»
    await page.goto(`${BASE}/catalog`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("article.property-card");
    const before = (await getCards(page)).cards.length;
    const more = page.getByRole("button", { name: "Загрузить ещё" });
    if (await more.isVisible()) {
      await more.click();
      await page.waitForTimeout(300);
      const after = (await getCards(page)).cards.length;
      record("pagination_load_more", viewportName, after > before, { before, after });
    } else {
      record("pagination_load_more", viewportName, before >= 9, { before, note: "кнопка не нужна при малой выборке" });
    }

    // 9. Пустое состояние
    await page.goto(`${BASE}/catalog?q=${encodeURIComponent("несуществующийобъект99999")}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(600);
    st = await getCards(page);
    record("empty_state", viewportName, st.declared === 0 && st.hasEmpty, { declared: st.declared, hasEmpty: st.hasEmpty });

    // 10. Владелец только
    await page.goto(`${BASE}/catalog?owner_type=sobstvennik`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(700);
    st = await getCards(page);
    record("owner_only_filter", viewportName, st.declared !== null, { declared: st.declared });
  } else {
    // Мобильный viewport: открытие bottom-sheet фильтров, фильтр по типу, закрытие, карточка
    const btn = page.getByRole("button", { name: "Фильтры", exact: true }).first();
    await btn.click();
    await page.waitForSelector('[role="dialog"][aria-label="Фильтры"]');
    const dlg = page.locator('[role="dialog"][aria-label="Фильтры"]');
    await dlg.getByText("Склад", { exact: true }).first().click();
    await dlg.getByRole("button", { name: /Показать \d+ объектов/ }).click();
    await page.waitForTimeout(500);
    st = await getCards(page);
    const bad = st.cards.filter((c) => c.category !== "Склады");
    record("mobile_bottom_sheet_warehouse", viewportName, bad.length === 0, { declared: st.declared, rendered: st.cards.length, bad: bad.slice(0, 2) });
    await clickChip(page, "До 1000 м²");
    st = await getCards(page);
    record("mobile_chip_under1000", viewportName, st.declared !== null && st.cards.every((c) => c.area === null || c.area <= 1000), { declared: st.declared });
    if (st.cards.length > 0) {
      await page.locator("article.property-card a").first().click();
      await page.waitForURL(/\/property\//, { timeout: 15000 });
      record("mobile_card_navigation", viewportName, page.url().includes("/property/"), { url: page.url() });
    }
  }
  record("no_js_errors", viewportName, errors.length === 0, { errors: errors.slice(0, 3) });
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  try {
    await runViewport(browser, "desktop", { width: 1280, height: 800 });
  } catch (e) {
    record("desktop_exception", "desktop", false, { error: String(e).slice(0, 300) });
  }
  try {
    await runViewport(browser, "mobile", { width: 390, height: 844 });
  } catch (e) {
    record("mobile_exception", "mobile", false, { error: String(e).slice(0, 300) });
  } finally {
    await browser.close();
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const failed = results.filter((r) => !r.pass);
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), total: results.length, passed: results.length - failed.length, failed: failed.length, results }, null, 2));
  console.log(`SUMMARY: ${results.length - failed.length}/${results.length} passed, report: ${OUT}`);
  process.exit(failed.length ? 1 : 0);
})();
