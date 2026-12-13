import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import type { Metadata } from "next";
import { getProperties, getProperty } from "@/lib/api";
import { formatArea, formatPrice } from "@/lib/property";
import { Badge } from "@/components/ui/badge";
import { Gallery } from "@/components/property/gallery";
import { FavoriteCompareActions } from "@/components/favorites/favorite-compare-actions";
import { LazyMap } from "@/components/property/lazy-map";
import { LeadForm } from "@/components/forms/lead-form";
import { PropertyCard } from "@/components/ui/property-card";
import { ViewTracker } from "@/components/property/view-tracker";
import { VirtualTour } from "@/components/property/virtual-tour";
import { VideoReview } from "@/components/property/video-review";
import { ShareButtons } from "@/components/property/share-buttons";
import { PropertyCta } from "@/components/ab-tests";
import { nearestStations, formatDistance } from "@/lib/metro";

const PHONE_HREF = "tel:+79778001981";

export async function generateStaticParams() {
  const all = await getProperties();
  return all.map((p) => ({ id: p.slug || String(p.id) }));
}

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const p = await getProperty(params.id);
  // Неизвестный/снятый id: помечаем noindex (страница показывает «не найдена»)
  if (!p) return { title: "Объект — Центр Развития Бизнеса", robots: { index: false, follow: false } };
  // Снятые/сданные объекты не индексируем: в sitemap их нет, здесь noindex
  const снят = p.status === "Снято" || p.status === "Сдано";
  if (снят) return { title: `${p.title} — Центр Развития Бизнеса`, robots: { index: false, follow: false } };
  const photo = p.photos?.[0];
  const ogDesc = `${p.area ? p.area + ' м² · ' : ''}${p.pricePerM2 ? p.pricePerM2.toLocaleString('ru-RU') + ' ₽/м²/мес' : p.price ? p.price.toLocaleString('ru-RU') + ' ₽' : 'цена по запросу'} · ${p.district ?? 'Москва и область'}`;
  return {
    title: `${p.title} — Центр Развития Бизнеса`,
    description: p.description?.slice(0, 160) ?? `${p.title}: ${p.area ?? ""} м², ${p.district ?? "Москва и область"}. Аренда и продажа складов — Центр Развития Бизнеса.`,
    alternates: { canonical: `https://vip-makler.online/property/${p.slug ?? p.id}` },
    openGraph: {
      title: p.title,
      description: ogDesc,
      url: `https://vip-makler.online/property/${p.slug ?? p.id}`,
      type: "website",
      ...(photo ? { images: [{ url: photo }] } : {}),
    },
  };
}

export default async function PropertyPage({ params }: { params: { id: string } }) {
  const property = await getProperty(params.id);
  if (!property) notFound();
  if (property.slug && params.id !== property.slug) permanentRedirect(`/property/${property.slug}`);

  const photos = property.photos ?? (property.photo ? [property.photo] : []);
  const hasPhotos = photos.length > 0;
  const isSparse = !property.area || !property.price || !property.description;
  const isRent = property.deal !== "sale";
  const total = property.pricePerM2 && property.area ? Math.round(property.pricePerM2 * property.area) : property.price;

  const paramsGrid = [
    { value: formatArea(property.area), label: "Площадь" },
    property.ceilingHeight ? { value: `${property.ceilingHeight} м`, label: "Высота потолков" } : null,
    property.docks ? { value: String(property.docks), label: "Доки" } : null,
    property.propertyClass ? { value: property.propertyClass, label: "Класс" } : null,
  ].filter(Boolean) as { value: string; label: string }[];

  const all = await getProperties();
  const similar = all.filter((p) => p.id !== property.id && p.district === property.district).slice(0, 3);
  const similarFallback = similar.length ? similar : all.filter((p) => p.id !== property.id).slice(0, 3);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "RealEstateListing",
    name: property.title,
    description: property.description?.slice(0, 300) ?? property.title,
    url: `https://vip-makler.online/property/${property.slug ?? property.id}`,
    ...(photos.length ? { image: photos.slice(0, 5) } : {}),
    ...(property.address
      ? { address: { "@type": "PostalAddress", streetAddress: property.address, addressCountry: "RU" } }
      : {}),
    ...(property.lat && property.lng
      ? { geo: { "@type": "GeoCoordinates", latitude: property.lat, longitude: property.lng } }
      : {}),
    ...(property.price
      ? {
          offers: {
            "@type": "Offer",
            price: property.price,
            priceCurrency: "RUB",
            availability: "https://schema.org/InStock",
          },
        }
      : {}),
    floorSize: property.area
      ? { "@type": "QuantitativeValue", value: property.area, unitCode: "MTK" }
      : undefined,
  };

  const videoLd = property.videoUrl ? {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: `Видеообзор: ${property.title}`,
    description: property.description?.slice(0, 200) ?? `Видеообзор объекта ${property.title}`,
    thumbnailUrl: photos[0] ?? "https://vip-makler.online/img/objects/239/large.webp",
    uploadDate: (property.publishedAt ?? "2026-12-01").slice(0, 10),
    embedUrl: property.videoUrl,
  } : null;

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Главная", item: "https://vip-makler.online/" },
      { "@type": "ListItem", position: 2, name: isRent ? "Аренда" : "Продажа", item: "https://vip-makler.online/catalog" },
      ...(property.district
        ? [{ "@type": "ListItem", position: 3, name: property.district, item: `https://vip-makler.online/catalog?district=${encodeURIComponent(property.district)}` }]
        : []),
      { "@type": "ListItem", position: property.district ? 4 : 3, name: property.title },
    ],
  };

  return (
    <main className="pb-24 lg:pb-0">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }} />
      {videoLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(videoLd) }} />}
      <ViewTracker id={property.id} />
      {/* Sticky info bar */}
      <div className="sticky top-[60px] z-40 border-b border-border bg-surface/95 backdrop-blur">
        <div className="container-site flex h-14 items-center justify-between gap-4">
          <p className="truncate font-semibold">{property.title}</p>
          <div className="flex items-center gap-4 shrink-0">
            <span className="price hidden sm:block text-lg font-semibold">
              {property.pricePerM2 ? `${property.pricePerM2.toLocaleString("ru-RU")} ₽/м²/мес` : formatPrice(property.price)}
            </span>
            <a href={PHONE_HREF} className="btn-primary !h-9 !px-4 !text-sm">Позвонить</a>
          </div>
        </div>
      </div>

      <div className="container-site py-8 space-y-10">
        {/* Breadcrumbs */}
        <nav aria-label="Хлебные крошки" className="text-sm text-text-secondary">
          <Link href="/" className="hover:text-accent">Главная</Link>
          <span className="mx-2">›</span>
          <Link href="/catalog" className="hover:text-accent">{isRent ? "Аренда" : "Продажа"}</Link>
          {property.district && (
            <>
              <span className="mx-2">›</span>
              <Link href={`/catalog?district=${encodeURIComponent(property.district)}`} className="hover:text-accent">{property.district}</Link>
            </>
          )}
          <span className="mx-2">›</span>
          <span className="text-text-primary">Объект {property.id}</span>
        </nav>

        <div className="grid gap-10 lg:grid-cols-[1fr_380px]">
          <div className="space-y-10">
            <div>
              <h1 className="mb-4 text-2xl font-bold leading-tight lg:text-3xl">{property.title}</h1>
              <Gallery photos={photos} title={property.title} requestPhotosHref={isSparse ? "#sparse-lead-form" : "#lead-form"} />
            </div>
            <FavoriteCompareActions propertyId={property.id} />
            <ShareButtons title={property.title} />
            {property.lat && property.lng && (
              <section aria-labelledby="nearby-h" className="rounded-card border border-border bg-surface p-5">
                <h2 id="nearby-h" className="mb-2 text-xl font-semibold">Объекты рядом на карте</h2>
                <p className="mb-3 text-sm text-text-secondary">Посмотрите склады и производства в радиусе от этого адреса на интерактивной карте.</p>
                <Link href={`/map?near=${property.lat},${property.lng}`} className="btn-secondary !h-10">🗺 Открыть объекты рядом</Link>
              </section>
            )}

            {isSparse && (
              <section className="rounded-card border border-accent/40 bg-accent/5 p-6" aria-labelledby="sparse-h">
                <h2 id="sparse-h" className="mb-2 text-xl font-semibold">Информация уточняется</h2>
                <p className="mb-4 text-sm text-text-secondary">
                  Часть характеристик или стоимость ещё согласовываются с собственником. Оставьте заявку — брокер уточнит детали и пришлёт актуальные условия по объекту #{property.id}.
                </p>
                <LeadForm
                  formId="sparse-lead-form"
                  title={hasPhotos ? "Уточнить детали у брокера" : "Запросить фото и детали"}
                  compact
                  propertyId={property.id}
                  defaultComment={`Прошу уточнить детали по объекту #${property.id}${hasPhotos ? "" : " и прислать фотографии"}`}
                />
              </section>
            )}

            {property.videoUrl && (
              <section aria-labelledby="video-h">
                <h2 id="video-h" className="mb-4 text-2xl font-semibold">Видеообзор</h2>
                <VideoReview url={property.videoUrl} title={property.title} />
              </section>
            )}

            {property.virtualTourUrl && (
              <section aria-labelledby="tour-h">
                <h2 id="tour-h" className="mb-4 text-2xl font-semibold">3D-тур</h2>
                <VirtualTour url={property.virtualTourUrl} title={property.title} />
              </section>
            )}

            {property.badges && property.badges.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {property.badges.includes("exclusive") && <Badge variant="accent">Эксклюзив</Badge>}
                {property.badges.includes("ready") && <Badge variant="success">Готов к заезду</Badge>}
                {property.badges.includes("verified") && <Badge variant="primary">Проверенный собственник</Badge>}
              </div>
            )}

            {/* Основные параметры */}
            <section aria-labelledby="params-h">
              <h2 id="params-h" className="mb-4 text-2xl font-semibold">Основные параметры</h2>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {paramsGrid.map((p) => (
                  <div key={p.label} className="rounded-card border border-border bg-surface p-4 text-center">
                    <p className="font-mono text-xl font-semibold">{p.value}</p>
                    <p className="mt-1 text-sm text-text-secondary">{p.label}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Описание */}
            <section aria-labelledby="desc-h" className="rounded-card border border-border bg-surface p-6">
              <h2 id="desc-h" className="mb-4 text-2xl font-semibold">Описание</h2>
              <p className="whitespace-pre-line text-base leading-relaxed text-[#333]">
                {property.description ??
                  `Информация уточняется. ${property.title}. ${property.district ? `Расположен в районе ${property.district}. ` : ""}Подробности и фотографии запросите у брокера — позвоните или оставьте заявку.`}
              </p>
            </section>

            {/* Расположение */}
            <section aria-labelledby="map-h">
              <h2 id="map-h" className="mb-4 text-2xl font-semibold">Расположение</h2>
              {property.metroStation && (
                <p className="mb-3">
                  <Link
                    href={`/catalog?metro=${encodeURIComponent(property.metroStation)}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-sm font-medium hover:border-accent"
                  >
                    <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: property.metroColor || "#9ca3af" }} aria-hidden="true" />
                    🚇 {property.metro ?? `м. ${property.metroStation}`}
                  </Link>
                </p>
              )}
              {property.lat && property.lng && (
                <div className="mb-4 flex flex-wrap gap-2">
                  {nearestStations(property.lat, property.lng, 3).map((st) => (
                    <Link key={`${st.line}-${st.name}`} href={`/catalog?metro=${encodeURIComponent(st.name)}`} className="flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-sm hover:border-accent">
                      <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: st.color }} aria-hidden="true" />
                      {st.name} · {formatDistance(st.distance)}
                    </Link>
                  ))}
                </div>
              )}
              {/* TX-таблица: технические характеристики (З1) */}
              {(() => {
                const a = (property.attributes ?? {}) as Record<string, unknown>;
                const rows: [string, string | null][] = [
                  ["Класс", (a.warehouse_class as string) ?? null],
                  ["Тип полов", (a.floor_type as string) ?? null],
                  ["Нагрузка на пол", a.floor_load ? `${a.floor_load} т/м²` : null],
                  ["Высота потолков", property.ceilingHeight ? `${property.ceilingHeight} м` : (a.ceiling_height_m ? `${a.ceiling_height_m} м` : null)],
                  ["Мощность электричества", property.powerKw ? `${property.powerKw} кВт` : null],
                  ["Ворота", property.gatesCount ? `${property.gatesCount} шт` : (a.gates_type ? String(a.gates_type) : null)],
                  ["Ж/д ветка", property.railway || a.rail_branch ? "да" : null],
                  ["Отопление", property.heating === true || a.heating === true ? "да" : a.heating === false ? "нет" : null],
                  ["Вентиляция", property.ventilation ? "да" : null],
                  ["Охрана", property.security ? "да" : null],
                  ["Пожарная сигнализация", property.fireAlarm ? "да" : null],
                  ["Кран", property.crane ? "да" : null],
                ].filter((r): r is [string, string] => r[1] !== null);
                if (!rows.length) return null;
                return (
                  <section className="mt-6" aria-labelledby="tx-h">
                    <h2 id="tx-h" className="mb-3 text-xl font-semibold">Технические характеристики</h2>
                    <table className="w-full overflow-hidden rounded-card border border-border text-sm">
                      <tbody>
                        {rows.map(([k, v], i) => (
                          <tr key={k} className={i % 2 ? "bg-surface" : "bg-white"}>
                            <td className="border-b border-border/60 px-4 py-2.5 text-text-secondary">{k}</td>
                            <td className="border-b border-border/60 px-4 py-2.5 font-semibold">{v}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="mt-2 text-xs text-text-muted">Характеристики из карточки объекта; недостающие параметры уточняйте у брокера — дополняем по запросу.</p>
                  </section>
                );
              })()}

              {/* Условия аренды/продажи (З1) */}
              {(() => {
                const ppm2 = property.area && property.price ? Math.round(property.price / property.area) : null;
                const rows: [string, string][] = [
                  ["Ставка", ppm2 ? `${ppm2.toLocaleString("ru-RU")} ₽/м²/мес` : property.price ? `${property.price.toLocaleString("ru-RU")} ₽` : "Цена по запросу"],
                  ["Итого в месяц", property.price ? property.price.toLocaleString("ru-RU") + " ₽" : "Информация уточняется"],
                  ["OPEX (эксплуатация)", "по запросу"],
                  ["Индексация", "по договору (обычно ИПЦ)"],
                  ["Арендные каникулы", "обсуждаются"],
                  ["Обеспечительный платёж", "как правило 1 месяц"],
                  ["Минимальный срок", "от 11 месяцев"],
                ];
                return (
                  <div className="mt-6">
                    <h2 id="terms2-h" className="mb-3 text-xl font-semibold">{isRent ? "Условия аренды" : "Условия сделки"}</h2>
                    <table className="w-full overflow-hidden rounded-card border border-border text-sm">
                      <tbody>
                        {rows.map(([k, v], i) => (
                          <tr key={k} className={i % 2 ? "bg-surface" : "bg-white"}>
                            <td className="border-b border-border/60 px-4 py-2.5 text-text-secondary">{k}</td>
                            <td className="border-b border-border/60 px-4 py-2.5 font-semibold">{v}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
              <LazyMap lat={property.lat} lng={property.lng} address={property.address} />
              {property.lat && property.lng ? (
                <a
                  href={`https://yandex.ru/maps/?rtext=~${property.lat},${property.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-4 inline-flex items-center gap-2 rounded-lg border border-accent px-4 py-2 text-sm font-semibold text-accent hover:bg-accent hover:text-white"
                >
                  🚗 Построить маршрут
                </a>
              ) : null}
              <a
                href={`/api/properties/${property.id}/pdf`}
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-accent px-4 py-2 text-sm font-semibold text-accent hover:bg-accent hover:text-white"
              >
                📄 Создать презентацию (PDF)
              </a>
              {property.distanceFromMkad && (
                <p className="mt-3 text-sm text-text-secondary">• {property.distanceFromMkad}</p>
              )}
              {(() => {
                const fr = (property.attributes as Record<string, unknown> | undefined)?.fair_rate as
                  | { ok?: boolean; fair_ppm2?: number; fair_total?: number; delta_pct?: number; analogs?: number }
                  | undefined;
                if (!fr?.ok || !fr.fair_ppm2 || fr.fair_ppm2 <= 0) return null;
                const ppm2Now = property.pricePerM2 ?? 0;
                const priceKnown = ppm2Now >= 50 && ppm2Now <= 5000;
                const delta = fr.delta_pct ?? 0;
                return (
                  <div className="mt-4 rounded-card border border-border bg-surface p-4">
                    <div className="mb-1 text-sm font-semibold">Справедливая ставка (AI-оценка){!priceKnown ? " · цена по запросу" : ""}</div>
                    <div className="text-sm text-text-secondary">
                      ≈ {Number(fr.fair_ppm2).toLocaleString("ru-RU")} ₽/м²/мес
                      {fr.fair_total ? ` · ${Number(fr.fair_total).toLocaleString("ru-RU")} ₽/мес за объект` : ""}
                      {fr.analogs ? ` · аналогов: ${fr.analogs}` : ""}
                    </div>
                    {priceKnown && Math.abs(delta) > 5 && Math.abs(delta) <= 80 && (
                      <div className={"mt-1 text-sm font-medium " + (delta < 0 ? "text-green-700" : "text-amber-700")}>
                        Текущая ставка на {Math.abs(delta)}% {delta < 0 ? "ниже" : "выше"} оценки
                      </div>
                    )}
                    <div className="mt-1 text-xs text-text-muted">AI-оценка по базе ЦРБ — верифицирует брокер. Не является офертой.</div>
                  </div>
                );
              })()}
              {property.infra && (
                <div className="mt-3 space-y-1 text-sm text-text-secondary">
                  {typeof property.infra.mkad_min === "number" && (
                    <p>🚗 до МКАД ~{property.infra.mkad_min} мин ({property.infra.mkad_km} км)</p>
                  )}
                  {property.infra.marketplace_name && typeof property.infra.marketplace_min === "number" && (
                    <p>📦 до {property.infra.marketplace_name} ~{property.infra.marketplace_min} мин ({property.infra.marketplace_km} км)</p>
                  )}
                </div>
              )}
            </section>

            {/* Условия */}
            <section aria-labelledby="terms-h" className="rounded-card border border-border bg-surface p-6">
              <h2 id="terms-h" className="mb-4 text-2xl font-semibold">
                {isRent ? "Условия аренды" : "Условия продажи"}
              </h2>
              <ul className="space-y-2 text-[15px]">
                {property.pricePerM2 && <li>• Ставка: <span className="price font-semibold">{property.pricePerM2.toLocaleString("ru-RU")} ₽/м²/мес</span></li>}
                {total && <li>• Итого: <span className="price font-semibold">{formatPrice(total)}{isRent ? "/мес" : ""}</span></li>}
                {isRent && <li>• Коммунальные: по счётчикам</li>}
                {isRent && <li>• Депозит и срок — обсуждается с собственником</li>}
              </ul>
            </section>
          </div>

          {/* Сайдбар: контакты + форма */}
          <aside className="space-y-6 lg:sticky lg:top-[136px] self-start">
            <div className="rounded-card border border-border bg-surface p-6">
              <p className="text-2xl font-semibold font-mono">
                {property.pricePerM2 ? `${property.pricePerM2.toLocaleString("ru-RU")} ₽/м²/мес` : formatPrice(property.price)}
              </p>
              {property.pricePerM2 && total ? (
                <p className="mt-1 text-sm text-text-secondary">= {formatPrice(total)}/мес за {formatArea(property.area)}</p>
              ) : null}
              <div className="mt-5 border-t border-border pt-5">
                <p className="font-semibold">Сергей Исайкин</p>
                <p className="mb-4 text-sm text-text-secondary">15 лет в коммерческой недвижимости</p>
                <div className="flex flex-col gap-2">
                  <PropertyCta phoneHref={PHONE_HREF} />
                  <div className="grid grid-cols-2 gap-2">
                    <a href="https://wa.me/79778001981" className="btn-secondary !h-11">WhatsApp</a>
                    <a href="https://t.me/vipmakler" className="btn-secondary !h-11">Telegram</a>
                  </div>

                </div>
              </div>
            </div>
            <div className="rounded-card border border-border bg-surface p-6">
              <LeadForm title="Записаться на просмотр" propertyId={property.id} />

              {/* Брокер (З1) */}
              <section className="mt-6 rounded-card border border-border bg-surface p-5">
                <div className="flex items-start gap-4">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[#1a2332] text-xl font-bold text-white">СИ</div>
                  <div>
                    <div className="font-semibold">Сергей Исайкин</div>
                    <div className="text-sm text-text-secondary">Брокер, 15+ лет в складской недвижимости</div>
                    <div className="text-sm text-text-secondary">Специализация: Красногорск, Химки, Истра, Зеленоград</div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <a href="tel:+79778001981" className="rounded-lg bg-[#b93c00] px-4 py-2 text-sm font-semibold text-white">Позвонить</a>
                      <a href="https://wa.me/79778001981" target="_blank" rel="noopener noreferrer" className="rounded-lg border border-border px-4 py-2 text-sm font-semibold">WhatsApp</a>
                      <a href="https://t.me/vipmakler" target="_blank" rel="noopener noreferrer" className="rounded-lg border border-border px-4 py-2 text-sm font-semibold">Telegram</a>
                    </div>
                  </div>
                </div>
              </section>

            </div>
          </aside>
        </div>

        {/* Похожие объекты */}
        {similarFallback.length > 0 && (
          <section aria-labelledby="similar-h">
            <h2 id="similar-h" className="mb-6 text-2xl font-semibold">Похожие объекты</h2>
            <div className="grid-properties">
              {similarFallback.map((p) => (
                <PropertyCard key={p.id} property={p} />
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Мобильный sticky bottom CTA */}
      <div className="fixed inset-x-0 bottom-0 z-40 flex gap-2 border-t border-border bg-surface p-3 lg:hidden">
        <button type="button" className="btn-icon border border-border" aria-label="В избранное">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M19 14c1.5-1.5 2-3 2-4.5A4.5 4.5 0 0 0 16.5 5c-1.7 0-3.2.9-4.5 2.5C10.7 5.9 9.2 5 7.5 5A4.5 4.5 0 0 0 3 9.5c0 1.5.5 3 2 4.5l7 7 7-7Z" />
          </svg>
        </button>
        <a href={PHONE_HREF} className="btn-secondary flex-1 !h-11">Звонок</a>
        <a href="#lead-form" className="btn-primary flex-1 !h-11">Заявка</a>
      </div>
    </main>
  );
}
