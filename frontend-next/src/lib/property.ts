export interface Property {
  id: string | number;
  slug?: string;
  title: string;
  // Статус объекта из БД («Найдено», «Снято», «Сдано»…) — для noindex снятых
  status?: string;
  type?: string;
  deal?: "rent" | "sale";
  price?: number;
  pricePerM2?: number;
  area?: number;
  address?: string;
  district?: string;
  distanceFromMkad?: string;
  propertyClass?: string;
  ceilingHeight?: number;
  docks?: number;
  photos?: string[];
  photo?: string;
  description?: string;
  badges?: ("exclusive" | "ready" | "verified")[];
  sourceUrl?: string;
  lat?: number;
  lng?: number;
  metro?: string;
  metroStation?: string;
  metroLine?: string;
  metroColor?: string;
  metroDistance?: string;
  publishedAt?: string;
  createdAt?: string;
  sellerType?: string;
  isOwner?: boolean;
  views?: number;
  virtualTourUrl?: string;
  videoUrl?: string;
  attributes?: Record<string, unknown>;
  infra?: {
    mkad_km?: number;
    mkad_min?: number;
    marketplace_name?: string;
    marketplace_km?: number;
    marketplace_min?: number;
  };
  // Предвычисленная категория (см. getCategoryId). Нужна компактным спискам,
  // где `description` не передаётся в клиент, а фильтр по типу должен работать.
  categoryId?: string;
  // Административный округ Москвы (ЦАО, САО, …) — вычисляется по координатам
  // (point-in-polygon по границам районов, см. lib/ao.ts).
  ao?: string;
  // Расширенные параметры (для фильтров каталога)
  powerKw?: number;
  floor?: string;
  gatesCount?: number;
  condition?: "ready" | "repair" | "shell";
  crane?: boolean;
  railway?: boolean;
  heating?: boolean;
  ventilation?: boolean;
  fireAlarm?: boolean;
  video?: boolean;
  security?: boolean;
}

export function formatPrice(value?: number): string {
  if (!value) return "Цена по запросу";
  return `${value.toLocaleString("ru-RU")} ₽`;
}

export function formatArea(value?: number): string {
  if (!value) return "";
  return `${value.toLocaleString("ru-RU")} м²`;
}
