import { promises as fs } from "fs";
import path from "path";
import type { Property } from "@/lib/property";
import { getCategoryId } from "@/lib/categories";
import { moscowAO } from "@/lib/ao";
import { mockProperties } from "@/lib/mock-properties";

const API_BASE = process.env.PROPERTIES_API_BASE ?? "https://vip-makler.online";
const SITE_ORIGIN = "https://vip-makler.online";

export interface SiteStats {
  active: number;
  archived: number;
  requests: number;
  years_on_market: number;
  catalog_total?: number;
  updated_at?: string;
  breakdown?: {
    active_published: number;
    archived_withdrawn: number;
    archived_rented: number;
    broker_catalog: number;
    leads_requests: number;
    owner_requests: number;
  };
}

export async function getSiteStats(): Promise<SiteStats> {
  const fallback: SiteStats = { active: 0, archived: 0, requests: 0, years_on_market: 15, catalog_total: 0 };
  try {
    const res = await fetch(`${API_BASE}/api/stats`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as Partial<SiteStats>;
    return {
      active: Number(data.active) || fallback.active,
      archived: Number(data.archived) || fallback.archived,
      requests: Number(data.requests) || fallback.requests,
      years_on_market: Number(data.years_on_market) || 15,
      catalog_total: Number(data.catalog_total) || fallback.catalog_total,
      updated_at: data.updated_at,
      breakdown: data.breakdown,
    };
  } catch {
    return fallback;
  }
}

// Известные локации для фильтра по району (парсим из полного адреса)
const knownDistricts = [
  "Красногорск", "Нахабино", "Дедовск", "Митино", "Зеленоград", "Солнечногорск",
  "Химки", "Истра", "Долгопрудный", "Балашиха", "Одинцово", "Мытищи", "Королёв",
  "Пушкино", "Лобня", "Клин", "Волоколамск", "Голицыно", "Звенигород",
  "Краснознаменск", "Тушино", "Брёхово", "Юрлово",
];

interface ApiProperty {
  id: string;
  slug?: string;
  title: string;
  type?: string;
  area?: number;
  price?: number;
  location?: string;
  region?: string;
  image?: string;
  images?: string[];
  height?: string;
  features?: string[];
  description?: string;
  sourceUrl?: string;
  lat?: number;
  lon?: number;
  metro?: string;
  metroStation?: string;
  metroLine?: string;
  metroColor?: string;
  metroDistance?: string;
  status?: string;
  publishedAt?: string;
  createdAt?: string;
  sellerType?: string;
  isOwner?: boolean;
  virtualTourUrl?: string;
  videoUrl?: string;
  attributes?: Record<string, unknown>;
  warehouseHeight?: number | string;
  warehouseGates?: number | string;
  warehousePower?: number | string;
}

function absoluteUrl(path?: string): string | undefined {
  if (!path) return undefined;
  return path.startsWith("http") ? path : `${SITE_ORIGIN}${path}`;
}

function parseDistrict(location?: string): string | undefined {
  if (!location) return undefined;
  return knownDistricts.find((d) => location.toLowerCase().includes(d.toLowerCase()));
}

function num(v: unknown): number | undefined {
  const n = Number(v);
  return v !== undefined && v !== null && v !== "" && !isNaN(n) ? n : undefined;
}

export function isUsablePhoto(url?: string): url is string {
  if (!url || !url.trim()) return false;
  const p = url.toLowerCase();
  return !p.includes("/placeholders/") && !p.endsWith("/images/warehouse.webp") && !p.endsWith("/warehouse.webp");
}

function mapProperty(raw: ApiProperty): Property {
  const photos = (raw.images ?? [])
    .map(absoluteUrl)
    .filter(isUsablePhoto);
  const cover = absoluteUrl(raw.image);
  if (isUsablePhoto(cover) && !photos.includes(cover)) photos.unshift(cover);

  const ceilingHeight =
    num(raw.warehouseHeight) ?? (raw.height ? parseInt(raw.height, 10) || undefined : undefined);
  const pricePerM2 =
    raw.price && raw.area && raw.area > 0 ? Math.round(raw.price / raw.area) : undefined;

  // Удобства и состояние — из features[] («кран-балка», «отопление», «ж/д ветка»…)
  // и attributes (floor, powerKva). Булевы поля = true только при явном совпадении.
  const fText = (raw.features ?? []).join(" ").toLowerCase();
  const has = (re: RegExp) => re.test(fText);
  const attrFloor = raw.attributes?.floor;
  const attrPower = raw.attributes?.powerKva ?? raw.attributes?.powerKw ?? raw.attributes?.power;

  return {
    id: raw.id,
    slug: raw.slug,
    title: raw.title,
    type: raw.type,
    status: raw.status,
    deal: "rent",
    price: raw.price,
    pricePerM2,
    area: raw.area,
    address: raw.location,
    district: parseDistrict(raw.location),
    ao: moscowAO(raw.lat, raw.lon),
    ceilingHeight,
    powerKw: num(raw.warehousePower) ?? num(attrPower),
    gatesCount: num(raw.warehouseGates),
    floor: typeof attrFloor === "string" ? attrFloor : undefined,
    condition: has(/готов к заезду|под ключ|готово к заезду/)
      ? "ready"
      : has(/требует ремонт|под ремонт/)
        ? "repair"
        : has(/коробка|без отделк|без ремонта|st shell/)
          ? "shell"
          : undefined,
    crane: has(/кран/i) || undefined,
    railway: has(/ж\/д|жд ветк|railway/) || undefined,
    heating: has(/отоплен/i) || undefined,
    ventilation: has(/вентиляц/i) || undefined,
    fireAlarm: has(/пожарн/i) || undefined,
    video: has(/видеонаблюд/i) || undefined,
    security: has(/охран/i) || undefined,
    photos,
    description: raw.description,
    sourceUrl: raw.sourceUrl,
    lat: raw.lat,
    lng: raw.lon,
    metro: raw.metro,
    metroStation: raw.metroStation,
    metroLine: raw.metroLine,
    metroColor: raw.metroColor,
    metroDistance: raw.metroDistance,
    publishedAt: raw.publishedAt,
    createdAt: raw.createdAt,
    sellerType: raw.sellerType,
    isOwner: raw.isOwner ?? (raw.sellerType === "owner" || raw.sellerType === "private"),
    virtualTourUrl:
      raw.virtualTourUrl ??
      (typeof raw.attributes?.virtualTour === "string" ? raw.attributes.virtualTour : undefined),
    videoUrl:
      raw.videoUrl ??
      (typeof raw.attributes?.video === "string" ? raw.attributes.video : undefined),
    attributes: (raw.attributes as Record<string, unknown>) ?? {},
    infra: (raw.attributes?.infra as Property["infra"]) ?? undefined,
  };
}

// Валидация цен: отсекаем мусорные значения, объект остаётся
// с пометкой «Цена по запросу», id попадает в отчёт для правки в CRM.
const PRICE_LIMITS = {
  rent: { min: 100, max: 10000 },      // ₽/м²/мес
  sale: { min: 10000, max: 500000 },   // ₽/м²
};

export interface PriceAnomaly {
  id: string | number;
  title: string;
  price?: number;
  area?: number;
  pricePerM2?: number;
  deal: string;
  reason: string;
}

function validatePrices(properties: Property[]): { valid: Property[]; anomalies: PriceAnomaly[] } {
  const anomalies: PriceAnomaly[] = [];
  const valid = properties.map((p) => {
    const deal = p.deal === "sale" ? "sale" : "rent";
    const limits = PRICE_LIMITS[deal];
    const ppm = p.pricePerM2;
    if (ppm === undefined) return p;
    if (ppm >= limits.min && ppm <= limits.max) return p;

    const reason =
      ppm < limits.min
        ? `Ставка ${ppm} ₽/м² подозрительно низкая для ${deal === "sale" ? "продажи" : "аренды"} — вероятно, в price внесена не итоговая сумма (цена за м² как общая, аванс и т.п.)`
        : `Ставка ${ppm} ₽/м² подозрительно высокая для ${deal === "sale" ? "продажи" : "аренды"} — вероятно, перепутаны цена и площадь или цена указана за другой период`;
    anomalies.push({ id: p.id, title: p.title, price: p.price, area: p.area, pricePerM2: ppm, deal, reason });
    return { ...p, price: undefined, pricePerM2: undefined };
  });
  return { valid, anomalies };
}

async function saveAnomalyReport(anomalies: PriceAnomaly[]) {
  try {
    const file = path.join(process.cwd(), "data", "price-anomalies.json");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(
      file,
      JSON.stringify({ generatedAt: new Date().toISOString(), total: anomalies.length, anomalies }, null, 2),
      "utf-8"
    );
  } catch (err) {
    console.error("[api] не удалось сохранить отчёт по ценам:", err);
  }
}

let cache: { at: number; data: Property[] } | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000;

export async function getProperties(): Promise<Property[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.data;
  try {
    const res = await fetch(`${API_BASE}/api/properties/?limit=500`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`API ${res.status}`);
    const raw = (await res.json()) as ApiProperty[];
    const { valid, anomalies } = validatePrices(raw.map(mapProperty));
    if (anomalies.length > 0) {
      console.warn(
        `[api] отфильтрованы цены у ${anomalies.length} объектов:`,
        anomalies.map((a) => a.id).join(", ")
      );
      await saveAnomalyReport(anomalies);
    }
    cache = { at: Date.now(), data: valid };
    return valid;
  } catch (err) {
    console.error("[api] /api/properties/ недоступен, используем моки:", err);
    return mockProperties;
  }
}

export async function getProperty(id: string): Promise<Property | undefined> {
  const all = await getProperties();
  const cached = all.find((p) => String(p.id) === id);
  if (cached) return cached;
  try {
    const res = await fetch(`${API_BASE}/api/properties/${encodeURIComponent(id)}`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return undefined;
    const raw = (await res.json()) as ApiProperty;
    return validatePrices([mapProperty(raw)]).valid[0];
  } catch {
    return undefined;
  }
}

// Компактная версия для клиентских списков (каталог):
// описание обрезано (нужно только для текстового поиска), лишних полей нет.
export function toListItem(p: Property): Property {
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    type: p.type,
    deal: p.deal,
    price: p.price,
    pricePerM2: p.pricePerM2,
    area: p.area,
    address: p.address,
    district: p.district,
    distanceFromMkad: p.distanceFromMkad,
    propertyClass: p.propertyClass,
    ceilingHeight: p.ceilingHeight,
    docks: p.docks,
    badges: p.badges,
    isOwner: p.isOwner,
    sellerType: p.sellerType,
    createdAt: p.createdAt ?? p.publishedAt,
    virtualTourUrl: p.virtualTourUrl,
    videoUrl: p.videoUrl,
    lat: p.lat,
    lng: p.lng,
    photos: p.photos?.slice(0, 1),
    description: p.description?.slice(0, 300),
    ao: p.ao,
    powerKw: p.powerKw,
    floor: p.floor,
    gatesCount: p.gatesCount,
    condition: p.condition,
    crane: p.crane,
    railway: p.railway,
    heating: p.heating,
    ventilation: p.ventilation,
    fireAlarm: p.fireAlarm,
    video: p.video,
    security: p.security,
  };
}

// Минимальная версия для карты. Описание не передаём вообще — категория
// предвычислена в categoryId, поэтому фильтр по типу продолжает работать.
export function toMapItem(p: Property): Property {
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    type: p.type,
    deal: p.deal,
    price: p.price,
    pricePerM2: p.pricePerM2,
    area: p.area,
    district: p.district,
    lat: p.lat,
    lng: p.lng,
    photos: p.photos?.slice(0, 1),
    categoryId: getCategoryId(p),
  };
}
