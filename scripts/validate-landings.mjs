// A-01 — CI-валидация SEO-посадочных страниц.
// Запуск: node scripts/validate-landings.mjs
const BASE = process.env.BASE_URL || "https://vip-makler.online";
const SLUGS = [
  ["krasnogorsk", "Красногорске"], ["khimki", "Химках"], ["zelenograd", "Зеленограде"],
  ["istra", "Истре"], ["solnechnogorsk", "Солнечногорске"], ["volokolamsk", "Волоколамске"],
  ["klin", "Клину"], ["zvenigorod", "Звенигороде"], ["odintsovo", "Одинцове"],
  ["nahabino", "Нахабино"], ["dedovsk", "Дедовске"], ["tushino", "Тушино"],
  ["mitino", "Митино"], ["svetlye-gory", "Светлых Горах"], ["brehovo", "Брехово"],
  ["yurlovo", "Юрлово"], ["snegiri", "Снегирях"], ["putilkovo", "Путилково"],
  ["aristovo", "Аристово"], ["pavlovskaya-sloboda", "Павловской Слободе"],
];

const errors = [];
const titles = new Set();
const descriptions = new Set();

for (const [slug, prep] of SLUGS) {
  const url = `${BASE}/sklady/arenda/${slug}/`;
  const res = await fetch(url);
  const html = await res.text();
  if (res.status !== 200) errors.push(`${slug}: HTTP ${res.status}`);
  const title = html.match(/<title>(.*?)<\/title>/)?.[1] || "";
  const desc = html.match(/<meta name="description" content="([^"]*)"/)?.[1] || "";
  const h1s = [...html.matchAll(/<h1\b[^>]*>(.*?)<\/h1>/gs)].map((m) => m[1].replace(/<[^>]+>/g, ""));
  const canonical = html.match(/<link rel="canonical" href="([^"]*)"/)?.[1] || "";
  if (!title.includes(prep)) errors.push(`${slug}: title не содержит «${prep}»: ${title}`);
  if (title.length > 70) errors.push(`${slug}: title длиннее 70 симв. (${title.length})`);
  if (!desc.includes(prep)) errors.push(`${slug}: description не содержит «${prep}»`);
  if (h1s.length !== 1 || !h1s[0].includes(prep)) errors.push(`${slug}: H1 некорректен (${h1s.length}): ${h1s.join("|")}`);
  if (!canonical.endsWith(`/sklady/arenda/${slug}/`)) errors.push(`${slug}: canonical ${canonical}`);
  if (titles.has(title)) errors.push(`${slug}: дубль title`);
  if (descriptions.has(desc)) errors.push(`${slug}: дубль description`);
  titles.add(title);
  descriptions.add(desc);

  const legacy = await fetch(`${BASE}/districts/${slug}`, { redirect: "manual" });
  if (![301, 308].includes(legacy.status)) errors.push(`${slug}: /districts/${slug} не редиректит (${legacy.status})`);
}

const sitemap = await (await fetch(`${BASE}/sitemap.xml`)).text();
if (sitemap.includes("/districts/")) errors.push("sitemap.xml содержит дубли /districts/*");

if (errors.length) {
  console.error("LANDING VALIDATION FAILED:\n" + errors.join("\n"));
  process.exit(1);
}
console.log(`LANDING VALIDATION OK: ${SLUGS.length} страниц, уникальные title/H1/description, 301 с /districts/*, чистый sitemap.`);
