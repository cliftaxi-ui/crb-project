"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PropertyCard } from "@/components/ui/property-card";
import { Button } from "@/components/ui/button";
import { SkeletonCard } from "@/components/ui/skeleton";
import type { Property } from "@/lib/property";
import { useCompare, useFavorites } from "@/lib/lk";
import { categories, getCategoryId, searchPropertiesText } from "@/lib/categories";
import { propertiesNearAnyStation } from "@/lib/metro";
import { YandexMetroPicker } from "@/components/metro/yandex-metro-picker";
import { MetroMap } from "@/components/metro/metro-map";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 9;

// Типы помещений для фильтра (мультивыбор)
const roomTypes = [
  { id: "warehouse", label: "Склад" },
  { id: "production", label: "Производство" },
  { id: "office", label: "Офис" },
  { id: "retail", label: "Торговое" },
  { id: "psn", label: "ПСН" },
  { id: "autoservice", label: "Автосервис" },
  { id: "food", label: "Пищевое производство" },
];

// Административные округа Москвы
const moscowDistricts = [
  "ЦАО", "САО", "ВАО", "ЗАО", "ЮЗАО", "ЮАО", "ЮВАО", "СВАО", "СЗАО", "ЗелАО", "НАО", "ТиНАО",
];

// Города Московской области
const moCities = [
  "Балашиха", "Бронницы", "Видное", "Волоколамск", "Воскресенск",
  "Дзержинский", "Дмитров", "Долгопрудный", "Домодедово", "Дубна",
  "Егорьевск", "Железнодорожный", "Жуковский", "Зарайск", "Звенигород",
  "Ивантеевка", "Икша", "Истра", "Кашира", "Клин", "Коломна",
  "Королёв", "Котельники", "Красноармейск", "Красногорск", "Краснознаменск",
  "Лобня", "Лосино-Петровский", "Луховицы", "Лыткарино", "Люберцы",
  "Можайск", "Мытищи", "Наро-Фоминск", "Ногинск", "Одинцово",
  "Озёры", "Орехово-Зуево", "Павловский Посад", "Подольск", "Протвино",
  "Пушкино", "Пущино", "Раменское", "Реутов", "Рошаль", "Руза",
  "Сергиев Посад", "Серпухов", "Солнечногорск", "Ступино", "Талдом",
  "Троицк", "Фрязино", "Химки", "Хотьково", "Черноголовка", "Чехов",
  "Шатура", "Щёлково", "Щербинка", "Электрогорск", "Электросталь", "Электроугли", "Юбилейный", "Яхрома",
];

const conditionOptions = [
  { id: "ready", label: "Готов к заезду" },
  { id: "repair", label: "Требует ремонта" },
  { id: "shell", label: "Коробка" },
];

const gateOptions = [
  { id: "0", label: "Нет" },
  { id: "1", label: "1" },
  { id: "2", label: "2" },
  { id: "3", label: "3+" },
];

const amenityOptions: { id: keyof Pick<Property, "crane" | "railway" | "heating" | "ventilation" | "fireAlarm" | "video" | "security">; label: string }[] = [
  { id: "crane", label: "Кран" },
  { id: "railway", label: "Ж/Д ветка" },
  { id: "heating", label: "Отопление" },
  { id: "ventilation", label: "Вентиляция" },
  { id: "fireAlarm", label: "Пожарная сигнализация" },
  { id: "video", label: "Видеонаблюдение" },
  { id: "security", label: "Охрана" },
];

const quickChips = [
  { label: "Готов к заезду", key: "ready" },
  { label: "Класс A", key: "classA" },
  { label: "До 1000 м²", key: "under1000" },
  { label: "Эксклюзив", key: "exclusive" },
  { label: "До 100 000 ₽", key: "price_under_100k" },
  { label: "100–300 тыс. ₽", key: "price_100_300k" },
  { label: "300 000+ ₽", key: "price_over_300k" },
  { label: "1 этаж", key: "floor_1" },
  { label: "2+ этажа", key: "floor_2plus" },
];

type Sort = "default" | "popular" | "price-asc" | "price-desc" | "area-asc" | "area-desc";

const splitParam = (v: string | null) => (v ? v.split(",").filter(Boolean) : []);

function Range({ label, unit, from, to, onFrom, onTo, fromPlaceholder = "от", toPlaceholder = "до" }: {
  label: string; unit: string; from: string; to: string;
  onFrom: (v: string) => void; onTo: (v: string) => void;
  fromPlaceholder?: string; toPlaceholder?: string;
}) {
  return (
    <div>
      <p className="label">{label}{unit ? `, ${unit}` : ""}</p>
      <div className="flex gap-2">
        <input className="input !h-10" type="number" min={0} placeholder={fromPlaceholder} value={from}
          onChange={(e) => onFrom(e.target.value)} aria-label={`${label} от`} />
        <input className="input !h-10" type="number" min={0} placeholder={toPlaceholder} value={to}
          onChange={(e) => onTo(e.target.value)} aria-label={`${label} до`} />
      </div>
    </div>
  );
}

function CheckGroup({ label, options, selected, onToggle, scrollable = false }: {
  label: string;
  options: { id: string; label: string }[];
  selected: string[];
  onToggle: (id: string, checked: boolean) => void;
  scrollable?: boolean;
}) {
  return (
    <div>
      <p className="label">{label}</p>
      <div className={cn("space-y-1.5 pr-1", scrollable && "max-h-44 overflow-y-auto")}>
        {options.map((o) => (
          <label key={o.id} className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#ff6f00]"
              checked={selected.includes(o.id)}
              onChange={(e) => onToggle(o.id, e.target.checked)}
            />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  );
}

export function CatalogClient({ properties }: { properties: Property[] }) {
  const params = useSearchParams();

  const [deal, setDeal] = useState(params.get("deal") ?? "rent");
  const [category, setCategory] = useState(params.get("type") ?? "");
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [metros, setMetros] = useState<string[]>(splitParam(params.get("metro")));
  const [metroRadius, setMetroRadius] = useState(Number(params.get("radius")) || 3000);
  const [metroMapOpen, setMetroMapOpen] = useState(params.get("view") === "metro");
  const [filtersOpenMobile, setFiltersOpenMobile] = useState(false);
  const [sort, setSort] = useState<Sort>((params.get("sort") as Sort) || "default");
  const [ownerOnly, setOwnerOnly] = useState(params.get("owner_type") === "sobstvennik" || params.get("owner") === "1");
  const [visible, setVisible] = useState(PAGE_SIZE);
  const { toggle: toggleFavorite, isFavorite } = useFavorites();
  const { toggle: toggleCompare, isCompared } = useCompare();
  const [subOpen, setSubOpen] = useState(false);
  const [subEmail, setSubEmail] = useState("");
  const [subDone, setSubDone] = useState<string | null>(null);

  // URL мог измениться при клиентском переходе (hero-поиск, меню) — синхронизируем
  useEffect(() => { setQuery(params.get("q") ?? ""); }, [params]);
  useEffect(() => { setCategory(params.get("type") ?? ""); }, [params]);
  useEffect(() => { setMetros(splitParam(params.get("metro"))); }, [params]);

  // === Расширенные фильтры (состояние ← URL) ===
  const [selectedDistricts, setSelectedDistricts] = useState<string[]>(splitParam(params.get("district")));
  const [roomTypeSel, setRoomTypeSel] = useState<string[]>(splitParam(params.get("ptype")));
  const [areaFrom, setAreaFrom] = useState(params.get("area_from") ?? "");
  const [areaTo, setAreaTo] = useState(params.get("area_to") ?? "");
  const [priceFrom, setPriceFrom] = useState(params.get("price_from") ?? "");
  const [priceTo, setPriceTo] = useState(params.get("price_to") ?? "");
  const [heightFrom, setHeightFrom] = useState(params.get("height_from") ?? "");
  const [heightTo, setHeightTo] = useState(params.get("height_to") ?? "");
  const [powerFrom, setPowerFrom] = useState(params.get("power_from") ?? "");
  const [powerTo, setPowerTo] = useState(params.get("power_to") ?? "");
  const [floorFrom, setFloorFrom] = useState(params.get("floor_from") ?? "");
  const [floorTo, setFloorTo] = useState(params.get("floor_to") ?? "");
  const [classes, setClasses] = useState<string[]>(splitParam(params.get("class")));
  const [conditions, setConditions] = useState<string[]>(splitParam(params.get("condition")));
  const [gates, setGates] = useState<string[]>(splitParam(params.get("gates")));
  const [amenities, setAmenities] = useState<string[]>(splitParam(params.get("amen")));
  const [chips, setChips] = useState<string[]>(splitParam(params.get("tag")));

  const toggleIn = (list: string[], id: string, checked: boolean) =>
    checked ? [...list, id] : list.filter((x) => x !== id);

  const filtered = useMemo(() => {
    let list = properties.filter((p) => (deal ? p.deal === deal || !p.deal : true));
    if (category) list = list.filter((p) => getCategoryId(p) === category);
    if (roomTypeSel.length) list = list.filter((p) => roomTypeSel.includes(getCategoryId(p)));
    if (query) list = searchPropertiesText(list, query);
    if (metros.length > 0) {
      list = propertiesNearAnyStation(list, metros, metroRadius);
    }
    // Округа Москвы — по вычисленному полю ao (point-in-polygon по координатам);
    // города МО — по вхождению в адрес. Внутри группы — ИЛИ.
    if (selectedDistricts.length) {
      const aoSel = selectedDistricts.filter((d) => moscowDistricts.includes(d));
      const citySel = selectedDistricts.filter((d) => !moscowDistricts.includes(d));
      list = list.filter((p) => {
        if (p.ao && aoSel.includes(p.ao)) return true;
        const hay = `${p.address ?? ""} ${p.district ?? ""}`.toLowerCase();
        return citySel.some((c) => hay.includes(c.toLowerCase()));
      });
    }
    if (areaFrom) list = list.filter((p) => (p.area ?? 0) >= Number(areaFrom));
    if (areaTo) list = list.filter((p) => (p.area ?? Infinity) <= Number(areaTo));
    const priceOf = (p: Property) => p.pricePerM2 ?? p.price ?? 0;
    if (priceFrom) list = list.filter((p) => priceOf(p) >= Number(priceFrom));
    if (priceTo) list = list.filter((p) => (p.pricePerM2 ?? p.price ?? Infinity) <= Number(priceTo));
    if (heightFrom) list = list.filter((p) => (p.ceilingHeight ?? 0) >= Number(heightFrom));
    if (heightTo) list = list.filter((p) => (p.ceilingHeight ?? Infinity) <= Number(heightTo));
    if (powerFrom) list = list.filter((p) => (p.powerKw ?? 0) >= Number(powerFrom));
    if (powerTo) list = list.filter((p) => (p.powerKw ?? Infinity) <= Number(powerTo));
    // Этаж: «1/5» → текущий этаж 1; «3» → 3
    const floorNum = (p: Property) => {
      if (!p.floor) return undefined;
      const n = parseInt(String(p.floor).split("/")[0], 10);
      return isNaN(n) ? undefined : n;
    };
    if (floorFrom) list = list.filter((p) => (floorNum(p) ?? 0) >= Number(floorFrom));
    if (floorTo) list = list.filter((p) => (floorNum(p) ?? Infinity) <= Number(floorTo));
    if (classes.length) list = list.filter((p) => p.propertyClass && classes.includes(p.propertyClass));
    if (conditions.length) list = list.filter((p) => p.condition && conditions.includes(p.condition));
    if (gates.length) {
      list = list.filter((p) => {
        const n = p.gatesCount ?? 0;
        return gates.some((g) => (g === "3" ? n >= 3 : n === Number(g)));
      });
    }
    // Удобства: И между группами — объект должен иметь каждое выбранное
    if (amenities.length) {
      list = list.filter((p) => amenities.every((a) => {
        const key = a as keyof Property;
        return p[key] === true;
      }));
    }
    if (chips.includes("ready")) list = list.filter((p) => p.condition === "ready" || p.badges?.includes("ready"));
    if (chips.includes("exclusive")) list = list.filter((p) => p.badges?.includes("exclusive"));
    if (chips.includes("classA")) list = list.filter((p) => p.propertyClass === "A");
    if (chips.includes("under1000")) list = list.filter((p) => (p.area ?? Infinity) <= 1000);
    if (chips.includes("price_under_100k")) list = list.filter((p) => (p.price ?? (p.pricePerM2 ?? 0) * (p.area ?? 0)) <= 100000);
    if (chips.includes("price_100_300k")) list = list.filter((p) => { const total = p.price ?? (p.pricePerM2 ?? 0) * (p.area ?? 0); return total > 100000 && total <= 300000; });
    if (chips.includes("price_over_300k")) list = list.filter((p) => (p.price ?? (p.pricePerM2 ?? 0) * (p.area ?? 0)) > 300000);
    if (chips.includes("floor_1")) list = list.filter((p) => floorNum(p) === 1);
    if (chips.includes("floor_2plus")) list = list.filter((p) => (floorNum(p) ?? 0) >= 2);
    if (ownerOnly) list = list.filter((p) => p.isOwner || p.sellerType === "owner" || p.sellerType === "private");

    switch (sort) {
      case "popular": return [...list].sort((a, b) => (b.views ?? 0) - (a.views ?? 0));
      case "price-asc": return [...list].sort((a, b) => (a.pricePerM2 ?? a.price ?? Infinity) - (b.pricePerM2 ?? b.price ?? Infinity));
      case "price-desc": return [...list].sort((a, b) => (b.pricePerM2 ?? b.price ?? 0) - (a.pricePerM2 ?? a.price ?? 0));
      case "area-asc": return [...list].sort((a, b) => (a.area ?? Infinity) - (b.area ?? Infinity));
      case "area-desc": return [...list].sort((a, b) => (b.area ?? 0) - (a.area ?? 0));
      default: return list;
    }
  }, [properties, deal, category, roomTypeSel, query, metros, metroRadius, selectedDistricts,
      areaFrom, areaTo, priceFrom, priceTo, heightFrom, heightTo, powerFrom, powerTo,
      floorFrom, floorTo, classes, conditions, gates, amenities, chips, ownerOnly, sort]);

  const resetFilters = () => {
    setCategory("");
    setQuery("");
    setMetros([]);
    setSelectedDistricts([]);
    setRoomTypeSel([]);
    setAreaFrom(""); setAreaTo("");
    setPriceFrom(""); setPriceTo("");
    setHeightFrom(""); setHeightTo("");
    setPowerFrom(""); setPowerTo("");
    setFloorFrom(""); setFloorTo("");
    setClasses([]);
    setConditions([]);
    setGates([]);
    setAmenities([]);
    setChips([]);
    setOwnerOnly(false);
    setSort("default");
    window.history.replaceState(null, "", "/catalog");
  };

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (ownerOnly) q.set("owner_type", "sobstvennik"); else { q.delete("owner_type"); q.delete("owner"); }
    if (sort !== "default") q.set("sort", sort); else q.delete("sort");
    if (chips.length) q.set("tag", chips.join(",")); else q.delete("tag");
    const qs = q.toString();
    window.history.replaceState(null, "", qs ? `/catalog?${qs}` : "/catalog");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerOnly, sort, chips]);

  // Записать текущие фильтры в URL (по кнопке «Применить»)
  const applyFilters = () => {
    const q = new URLSearchParams();
    if (deal !== "rent") q.set("deal", deal);
    if (category) q.set("type", category);
    if (query.trim()) q.set("q", query.trim());
    if (metros.length) q.set("metro", metros.join(","));
    if (metros.length && metroRadius !== 3000) q.set("radius", String(metroRadius));
    if (selectedDistricts.length) q.set("district", selectedDistricts.join(","));
    if (roomTypeSel.length) q.set("ptype", roomTypeSel.join(","));
    if (areaFrom) q.set("area_from", areaFrom);
    if (areaTo) q.set("area_to", areaTo);
    if (priceFrom) q.set("price_from", priceFrom);
    if (priceTo) q.set("price_to", priceTo);
    if (heightFrom) q.set("height_from", heightFrom);
    if (heightTo) q.set("height_to", heightTo);
    if (powerFrom) q.set("power_from", powerFrom);
    if (powerTo) q.set("power_to", powerTo);
    if (floorFrom) q.set("floor_from", floorFrom);
    if (floorTo) q.set("floor_to", floorTo);
    if (classes.length) q.set("class", classes.join(","));
    if (conditions.length) q.set("condition", conditions.join(","));
    if (gates.length) q.set("gates", gates.join(","));
    if (amenities.length) q.set("amen", amenities.join(","));
    if (chips.length) q.set("tag", chips.join(","));
    if (ownerOnly) q.set("owner_type", "sobstvennik");
    if (sort !== "default") q.set("sort", sort);
    const qs = q.toString();
    window.history.replaceState(null, "", qs ? `/catalog?${qs}` : "/catalog");
  };

  const filtersPanel = (
    <div className="space-y-6">
      <div>
        <p className="label">Тип сделки</p>
        <div className="flex gap-2">
          {[{ v: "rent", l: "Аренда" }, { v: "sale", l: "Продажа" }].map((o) => (
            <button
              key={o.v}
              type="button"
              onClick={() => setDeal(o.v)}
              className={cn(
                "flex-1 h-10 rounded-btn border text-sm font-medium transition-colors",
                deal === o.v ? "border-accent-btn bg-accent-btn text-[#212121]" : "border-border bg-surface hover:border-text-muted"
              )}
            >
              {o.l}
            </button>
          ))}
        </div>
      </div>

      <CheckGroup label="Тип помещения" options={roomTypes} selected={roomTypeSel}
        onToggle={(id, c) => setRoomTypeSel((v) => toggleIn(v, id, c))} scrollable />

      <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="h-4 w-4 accent-[#b93c00]"
          checked={ownerOnly}
          onChange={(e) => setOwnerOnly(e.target.checked)}
        />
        Только от собственника
      </label>

      <CheckGroup label="Районы Москвы" options={moscowDistricts.map((d) => ({ id: d, label: d }))}
        selected={selectedDistricts.filter((d) => moscowDistricts.includes(d))}
        onToggle={(id, c) => setSelectedDistricts((v) => toggleIn(v, id, c))} scrollable />

      <CheckGroup label="Города Московской области" options={moCities.map((d) => ({ id: d, label: d }))}
        selected={selectedDistricts.filter((d) => !moscowDistricts.includes(d))}
        onToggle={(id, c) => setSelectedDistricts((v) => toggleIn(v, id, c))} scrollable />

      <Range label="Площадь" unit="м²" from={areaFrom} to={areaTo} onFrom={setAreaFrom} onTo={setAreaTo} />
      <Range label="Цена" unit="₽/м²/мес" from={priceFrom} to={priceTo} onFrom={setPriceFrom} onTo={setPriceTo} />
      <Range label="Высота потолка" unit="м" from={heightFrom} to={heightTo} onFrom={setHeightFrom} onTo={setHeightTo} />
      <Range label="Электрическая мощность" unit="кВт" from={powerFrom} to={powerTo} onFrom={setPowerFrom} onTo={setPowerTo} />
      <Range label="Этаж" unit="" from={floorFrom} to={floorTo} onFrom={setFloorFrom} onTo={setFloorTo} fromPlaceholder="от (напр. 1)" toPlaceholder="до (напр. 5)" />

      <CheckGroup label="Класс" options={[{ id: "A", label: "A" }, { id: "B", label: "B" }, { id: "C", label: "C" }]}
        selected={classes} onToggle={(id, c) => setClasses((v) => toggleIn(v, id, c))} />

      <CheckGroup label="Состояние" options={conditionOptions}
        selected={conditions} onToggle={(id, c) => setConditions((v) => toggleIn(v, id, c))} />

      <CheckGroup label="Ворота" options={gateOptions}
        selected={gates} onToggle={(id, c) => setGates((v) => toggleIn(v, id, c))} />

      <CheckGroup label="Оснащение" options={amenityOptions}
        selected={amenities} onToggle={(id, c) => setAmenities((v) => toggleIn(v, id as string, c))} />

      <Button variant="primary" className="w-full !h-10" onClick={applyFilters}>
        Применить
      </Button>
      <Button variant="secondary" className="w-full !h-10" onClick={resetFilters}>
        Сбросить все
      </Button>
    </div>
  );

  return (
    <div className="container-site py-8">
      <h1 className="mb-6 text-2xl lg:text-3xl font-semibold">
        {query
          ? `Результаты поиска: «${query}»`
          : `${deal === "sale" ? "Аренда и продажа" : "Аренда"} коммерческой недвижимости в Москве и области`}
      </h1>

      {/* Поиск */}
      <form
        className="mb-4 flex gap-2"
        role="search"
        onSubmit={(e) => e.preventDefault()}
      >
        <input
          type="search"
          className="input !h-12 flex-1"
          placeholder="Поиск: название, адрес, район, метро…"
          aria-label="Поиск по объектам"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button type="button" className="btn-secondary !h-12" onClick={() => setQuery("")}>
            Сбросить
          </button>
        )}
      </form>

      {/* Категории */}
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Тип объекта">
        <button
          type="button"
          onClick={() => setCategory("")}
          className={cn(
            "rounded-full border px-4 py-2 text-sm transition-colors",
            !category ? "border-accent-btn bg-accent-btn text-[#212121]" : "border-border bg-surface hover:border-text-muted"
          )}
        >
          Все типы
        </button>
        {categories.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={category === c.id}
            onClick={() => setCategory(category === c.id ? "" : c.id)}
            className={cn(
              "rounded-full border px-4 py-2 text-sm transition-colors",
              category === c.id ? "border-accent-btn bg-accent-btn text-[#212121]" : "border-border bg-surface hover:border-text-muted"
            )}
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* Быстрые chips + сортировка */}
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary !h-10 lg:hidden" onClick={() => setFiltersOpenMobile(true)}>
          Фильтры
        </button>
        {quickChips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            onClick={() => setChips((prev) => (prev.includes(chip.key) ? prev.filter((c) => c !== chip.key) : [...prev, chip.key]))}
            className={cn(
              "rounded-full border px-4 py-2 text-sm transition-colors",
              chips.includes(chip.key) ? "border-accent-btn bg-accent-btn text-[#212121]" : "border-border bg-surface hover:border-text-muted"
            )}
            aria-pressed={chips.includes(chip.key)}
          >
            {chip.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setMetroMapOpen(true)}
          className={cn(
            "flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm transition-colors",
            metros.length > 0 ? "border-accent-btn bg-accent-btn text-[#212121]" : "border-border bg-surface hover:border-text-muted"
          )}
        >
          🚇 {metros.length > 0 ? `Метро: ${metros.length}` : "Метро"}
        </button>
        {metros.map((name) => (
          <span key={name} className="flex items-center gap-1.5 rounded-full border border-accent-btn px-3 py-2 text-sm text-accent-btn">
            {name}
            <button
              type="button"
              aria-label={`Снять ${name}`}
              className="font-bold"
              onClick={() => setMetros((prev) => prev.filter((n) => n !== name))}
            >
              ×
            </button>
          </span>
        ))}
        {metros.length > 0 && (
          <div className="flex gap-1">
            {[1500, 3000, 5000].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setMetroRadius(r)}
                className={cn(
                  "rounded-full border px-3 py-2 text-xs transition-colors",
                  metroRadius === r ? "border-primary bg-primary text-white" : "border-border bg-surface hover:border-text-muted"
                )}
              >
                {r < 1000 ? `${r} м` : `${r / 1000} км`}
              </button>
            ))}
          </div>
        )}
        <a href="/map" className="rounded-full border border-border bg-surface px-4 py-2 text-sm transition-colors hover:border-text-muted">
          🗺 Карта
        </a>
        <div className="ml-auto">
          <select
            className="input !h-10 !w-auto"
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label="Сортировка"
          >
            <option value="default">Сначала рекомендуемые</option>
            <option value="popular">Сначала популярные</option>
            <option value="price-asc">Цена: по возрастанию</option>
            <option value="price-desc">Цена: по убыванию</option>
            <option value="area-asc">Площадь: по возрастанию</option>
            <option value="area-desc">Площадь: по убыванию</option>
          </select>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-[300px_1fr]">
        {/* Фильтры — sidebar на десктопе */}
        <aside className="hidden lg:block">
          <div className="sticky top-[84px] max-h-[calc(100vh-100px)] space-y-4 overflow-y-auto pr-1">
            <div className="rounded-card border border-border bg-surface p-5">
              {filtersPanel}
            </div>
            <div className="rounded-card border border-border bg-surface p-4">
              <p className="mb-2 text-sm font-semibold">🚇 Метро</p>
              <div className="max-h-[300px] overflow-hidden">
                <MetroMap
                  compact
                  selected={metros[metros.length - 1] ?? null}
                  onSelect={(st) =>
                    setMetros((prev) =>
                      prev.includes(st.name) ? prev.filter((n) => n !== st.name) : [...prev, st.name]
                    )
                  }
                />
              </div>
              {metros.length > 0 && (
                <div className="mt-2 flex gap-1">
                  {[1500, 3000, 5000].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setMetroRadius(r)}
                      className={cn(
                        "flex-1 rounded-full border px-2 py-1 text-xs transition-colors",
                        metroRadius === r ? "border-primary bg-primary text-white" : "border-border bg-surface hover:border-text-muted"
                      )}
                    >
                      {r / 1000} км
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Bottom-sheet фильтры на мобильном */}
        {filtersOpenMobile && (
          <div className="fixed inset-0 z-[110] bg-black/50 lg:hidden" onClick={() => setFiltersOpenMobile(false)}>
            <div
              className="absolute inset-x-0 bottom-0 flex max-h-[92vh] flex-col rounded-t-modal bg-surface animate-slideUp"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-label="Фильтры"
            >
              <div className="shrink-0 px-5 pt-4">
                <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" aria-hidden="true" />
                <p className="mb-2 text-base font-semibold">Фильтры</p>
              </div>
              <div className="flex-1 overflow-y-auto px-5 pb-4">
                {filtersPanel}
              </div>
              <div className="shrink-0 border-t border-border p-4">
                <Button variant="primary" className="w-full" onClick={() => { applyFilters(); setFiltersOpenMobile(false); }}>
                  Показать {filtered.length} объектов
                </Button>
              </div>
            </div>
          </div>
        )}

        <div>
          <h2 className="sr-only">Список объектов</h2>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <p className="text-sm text-text-secondary">Найдено: {filtered.length}</p>
            <a href="/map" className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:border-accent">🗺 На карте</a>
            <button type="button" onClick={() => setSubOpen(true)} className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:border-accent">🔔 Следить за новыми</button>
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-card border border-border bg-surface p-10 text-center">
              <p className="mb-4 text-lg font-semibold">По вашим фильтрам ничего не найдено</p>
              <Button variant="secondary" onClick={resetFilters}>Сбросить фильтры</Button>
              <div className="mt-8">
                <p className="mb-3 text-sm text-text-secondary">Популярное сейчас:</p>
                <div className="flex flex-wrap justify-center gap-2">
                  {quickChips.map((c) => (
                    <button key={c.key} type="button" className="badge--outline" onClick={() => { resetFilters(); setChips([c.key]); }}>
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="grid-properties !xl:grid-cols-2 2xl:!grid-cols-3">
                {filtered.slice(0, visible).map((p) => (
                  <PropertyCard key={p.id} property={p} favorite={isFavorite(p.id)} onToggleFavorite={toggleFavorite} compared={isCompared(p.id)} onToggleCompare={toggleCompare} />
                ))}
              </div>
              {visible < filtered.length && (
                <div className="mt-8 text-center">
                  <Button variant="secondary" onClick={() => setVisible((v) => v + PAGE_SIZE)}>
                    Загрузить ещё
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Модалка выбора станции метро */}
      <Modal open={metroMapOpen} onClose={() => setMetroMapOpen(false)} title="Выберите станцию метро" large>
        <div className="mb-3 flex gap-1.5">
          {[1500, 3000, 5000].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setMetroRadius(r)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs transition-colors",
                metroRadius === r ? "border-primary bg-primary text-white" : "border-border bg-surface hover:border-text-muted"
              )}
            >
              {r / 1000} км
            </button>
          ))}
        </div>
        <YandexMetroPicker
          key={metroMapOpen ? "open" : "closed"}
          initialSelected={metros}
          onApply={(stations) => {
            setMetros(stations);
            setMetroMapOpen(false);
          }}
        />
        <p className="mt-3 text-sm text-text-secondary">
          Выберите одну или несколько станций и нажмите «Применить» — покажем объекты
          в радиусе {metroRadius / 1000} км от любой из них.
          Схемы метро — <a href="/metro" className="text-accent underline">на странице /metro</a>.
        </p>
      </Modal>
      {/* Модалка подписки на новые объекты (З4) */}
      {subOpen && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4" onClick={() => setSubOpen(false)}>
          <div className="w-full max-w-md rounded-card bg-surface p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-2 text-lg font-semibold">Новые объекты по вашему фильтру</h3>
            <p className="mb-3 text-sm text-text-secondary">
              Фильтр: {deal === "sale" ? "аренда и продажа" : "аренда"}
              {areaFrom || areaTo ? `, ${areaFrom || 0}–${areaTo || "∞"} м²` : ""}
              {query ? `, «${query}»` : ""}
            </p>
            {subDone ? (
              <p className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{subDone}</p>
            ) : (
              <>
                <input
                  type="email"
                  required
                  value={subEmail}
                  onChange={(e) => setSubEmail(e.target.value)}
                  placeholder="Ваш email"
                  className="mb-3 w-full rounded-lg border border-border px-3 py-2.5 text-sm"
                />
                <button
                  type="button"
                  className="btn-primary w-full"
                  onClick={async () => {
                    if (!subEmail.includes("@")) return;
                    const r = await fetch("/api/subscribe", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        email: subEmail,
                        filters: {
                          district: query || "",
                          area_from: Number(areaFrom) || 0,
                          area_to: Number(areaTo) || 0,
                        },
                      }),
                    });
                    const d = await r.json();
                    setSubDone(d.message || "Проверьте почту — отправили письмо с подтверждением.");
                  }}
                >
                  Подписаться (email)
                </button>
                <p className="mt-2 text-xs text-gray-400">
                  Дайджест раз в неделю по понедельникам. Отписка в один клик. Для Telegram-подписки —{' '}
                  <a href="/lk" className="underline">личный кабинет</a>.
                </p>
              </>
            )}
            <button type="button" className="mt-3 w-full text-sm text-text-secondary underline" onClick={() => setSubOpen(false)}>
              Закрыть
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function CatalogFallback() {
  return (
    <div className="container-site py-8">
      <div className="grid-properties">
        {Array.from({ length: 6 }).map((_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>

    </div>
  );
}
