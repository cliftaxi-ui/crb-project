"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Property } from "@/lib/property";
import { formatArea, formatPrice } from "@/lib/property";
import { categories, filterByCategory } from "@/lib/categories";
import { METRO_LINES, findStation, propertiesNearStation } from "@/lib/metro";
import { cn } from "@/lib/utils";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    ymaps?: any;
  }
}

const API_KEY = process.env.NEXT_PUBLIC_YANDEX_MAPS_API_KEY;
const RADII = [1500, 3000, 5000];

function loadYmaps(): Promise<any> {
  return new Promise((resolve, reject) => {
    if (window.ymaps) {
      window.ymaps.ready(() => resolve(window.ymaps));
      return;
    }
    const script = document.createElement("script");
    script.src = `https://api-maps.yandex.ru/2.1/?apikey=${API_KEY}&lang=ru_RU`;
    script.onload = () => window.ymaps?.ready(() => resolve(window.ymaps));
    script.onerror = reject;
    document.head.appendChild(script);
  });
}


// Цветовая индикация ставки: зелёный до 800, жёлтый 800–1200, красный 1200+
function rateColor(p: Property): string {
  const rate = p.pricePerM2 ?? (p.area && p.price ? p.price / p.area : 0);
  if (!rate || rate <= 0) return "#6b7280";
  if (rate < 800) return "#16a34a";
  if (rate <= 1200) return "#eab308";
  return "#dc2626";
}

function balloonHtml(p: Property): string {
  const photo = p.photos?.[0];
  const price = p.pricePerM2
    ? `${p.pricePerM2.toLocaleString("ru-RU")} ₽/м²/мес`
    : formatPrice(p.price);
  return `
    <div style="width:230px;font-family:Inter,Arial,sans-serif;">
      ${photo ? `<img src="${photo}" alt="" style="width:100%;height:120px;object-fit:cover;border-radius:8px;" />` : ""}
      <div style="font-weight:600;margin:8px 0 2px;font-size:14px;color:#1b5e20;">${p.title}</div>
      <div style="font-size:12px;color:#6b7280;">${formatArea(p.area)}${p.district ? ` · ${p.district}` : ""}</div>
      <div style="font-weight:600;color:#b93c00;margin:4px 0 8px;">${price}</div>
      <a href="/property/${p.id}" style="display:block;text-align:center;background:#b93c00;color:#fff;text-decoration:none;border-radius:8px;padding:8px;font-size:13px;font-weight:600;">Смотреть объект</a><a href="https://yandex.ru/maps/?rtext=~${p.lat},${p.lng}" target="_blank" rel="noopener" style="display:block;text-align:center;margin-top:6px;border:1px solid #b93c00;color:#b93c00;text-decoration:none;border-radius:8px;padding:7px;font-size:13px;font-weight:600;">🚗 Маршрут</a>
    </div>`;
}

export function MapClient({
  properties,
  heightClassName = "h-[calc(100vh-72px)]",
  initialZoom = 10,
}: {
  properties: Property[];
  // Высота контейнера: на /map — весь экран, на главной — блок внутри секции.
  heightClassName?: string;
  // Начальный зум: на главной 9 (вся Москва и область), на /map — 10.
  initialZoom?: number;
}) {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapObj = useRef<any>(null);
  const clustererRef = useRef<any>(null);
  const metroObjectsRef = useRef<any[]>([]);
  const radiusCircleRef = useRef<any>(null);

  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("");
  const [metro, setMetro] = useState("");
  const [radius, setRadius] = useState(3000);
  const [showMetro, setShowMetro] = useState(true);

  const filtered = useMemo(() => {
    let list = filterByCategory(properties, category);
    if (metro) {
      const st = findStation(metro);
      if (st) list = propertiesNearStation(list, st, radius);
    }
    return list.filter((p) => p.lat && p.lng);
  }, [properties, category, metro, radius]);

  // Инициализация карты
  useEffect(() => {
    if (!API_KEY) {
      setError("API-ключ Яндекс.Карт не задан");
      return;
    }
    let cancelled = false;
    let idleId = 0;
    const start = () => loadYmaps()
      .then((ymaps) => {
        if (cancelled || !mapRef.current || mapObj.current) return;
        const map = new ymaps.Map(mapRef.current, {
          center: [55.75, 37.55],
          zoom: initialZoom,
          controls: ["zoomControl", "typeSelector", "fullscreenControl"],
        });
        mapObj.current = map;

        // Кластер объектов
        const clusterer = new ymaps.Clusterer({
          preset: "islands#orangeClusterIcons",
          groupByCoordinates: false,
          clusterDisableClickZoom: false,
        });
        clustererRef.current = clusterer;

        // Э5-04: изохроны доступности от МКАД (15/30/60 мин, приближение кругами)
        const MKAD: [number, number] = [55.751244, 37.618423];
        const ISOCHRONES = [
          { km: 12, label: "15 мин от МКАД", color: "#ff6f00" },
          { km: 25, label: "30 мин от МКАД", color: "#f2a26a" },
          { km: 50, label: "60 мин от МКАД", color: "#f7cdb0" },
        ];
        for (const iso of ISOCHRONES) {
          const circle = new ymaps.Circle(
            [MKAD, iso.km * 1000],
            { hintContent: iso.label },
            { fillOpacity: 0.04, strokeOpacity: 0.35, strokeWidth: 1.5, strokeStyle: "dash", fillColor: iso.color, strokeColor: iso.color }
          );
          map.geoObjects.add(circle);
        }

        map.geoObjects.add(clusterer);

        // Метро поверх: линии + станции (полупрозрачные)
        for (const line of METRO_LINES) {
          const polyline = new ymaps.Polyline(
            line.stations.map((s) => [s.lat, s.lon]),
            { hintContent: line.name },
            {
              strokeColor: line.color,
              strokeWidth: 4,
              strokeOpacity: 0.45,
              interactivityModel: "default#transparent",
            }
          );
          map.geoObjects.add(polyline);
          metroObjectsRef.current.push(polyline);

          for (const st of line.stations) {
            const circle = new ymaps.Circle(
              [[st.lat, st.lon], 300],
              { hintContent: `${st.name} — ${line.name} (клик: объекты рядом)` },
              {
                fillColor: "#ffffff",
                fillOpacity: 0.85,
                strokeColor: line.color,
                strokeWidth: 2,
                strokeOpacity: 0.8,
                cursor: "pointer",
              }
            );
            circle.events.add("click", () => {
              setMetro(st.name);
              map.setCenter([st.lat, st.lon], Math.max(map.getZoom(), 12), { duration: 300 });
            });
            map.geoObjects.add(circle);
            metroObjectsRef.current.push(circle);
          }
        }

        setReady(true);
      })
      .catch(() => setError("Не удалось загрузить Яндекс.Карты"));

    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) idleId = ric(start, { timeout: 1200 });
    else idleId = window.setTimeout(start, 300);

    return () => {
      cancelled = true;
      if (ric && (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback) {
        (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(idleId);
      } else {
        clearTimeout(idleId);
      }
      mapObj.current?.destroy();
      mapObj.current = null;
      clustererRef.current = null;
      metroObjectsRef.current = [];
      radiusCircleRef.current = null;
    };
  }, [initialZoom]);

  // Обновление объектов на карте при изменении фильтров
  useEffect(() => {
    const ymaps = window.ymaps;
    const clusterer = clustererRef.current;
    if (!ready || !ymaps || !clusterer) return;

    clusterer.removeAll();
    const placemarks = filtered.map(
      (p) =>
        new ymaps.Placemark(
          [p.lat, p.lng],
          { balloonContent: balloonHtml(p), hintContent: p.title },
          { preset: "islands#circleDotIcon", iconColor: rateColor(p) }
        )
    );
    clusterer.add(placemarks);

    // Круг радиуса вокруг выбранной станции
    if (radiusCircleRef.current) {
      mapObj.current?.geoObjects.remove(radiusCircleRef.current);
      radiusCircleRef.current = null;
    }
    if (metro) {
      const st = findStation(metro);
      if (st && mapObj.current) {
        const circle = new ymaps.Circle(
          [[st.lat, st.lon], radius],
          {},
          { fillColor: "#ff6f00", fillOpacity: 0.08, strokeColor: "#ff6f00", strokeWidth: 2, strokeOpacity: 0.5, strokeStyle: "dash" }
        );
        mapObj.current.geoObjects.add(circle);
        radiusCircleRef.current = circle;
      }
    }
  }, [ready, filtered, metro, radius]);

  // Показ/скрытие метро
  useEffect(() => {
    for (const obj of metroObjectsRef.current) {
      if (showMetro) obj.options.set("visible", true);
      else obj.options.set("visible", false);
    }
  }, [showMetro, ready]);

  return (
    <div className={cn("flex flex-col", heightClassName)}>
      {/* Панель фильтров */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-4 py-3">
        <button
          type="button"
          onClick={() => setCategory("")}
          className={cn(
            "rounded-full border px-3 py-1.5 text-xs transition-colors",
            !category ? "border-accent-btn bg-accent-btn text-[#212121]" : "border-border bg-surface hover:border-text-muted"
          )}
        >
          Все типы
        </button>
        {categories.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCategory(category === c.id ? "" : c.id)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs transition-colors",
              category === c.id ? "border-accent-btn bg-accent-btn text-[#212121]" : "border-border bg-surface hover:border-text-muted"
            )}
          >
            {c.label}
          </button>
        ))}

        <div className="mx-2 h-6 w-px bg-border" aria-hidden="true" />

        <button
          type="button"
          onClick={() => setShowMetro((v) => !v)}
          className={cn(
            "rounded-full border px-3 py-1.5 text-xs transition-colors",
            showMetro ? "border-primary bg-primary text-white" : "border-border bg-surface hover:border-text-muted"
          )}
          aria-pressed={showMetro}
        >
          🚇 Метро
        </button>

        {metro && (
          <>
            <span className="rounded-full bg-accent-btn px-3 py-1.5 text-xs text-white">
              м. {metro}
              <button type="button" className="ml-1.5 font-bold" aria-label="Сбросить станцию" onClick={() => setMetro("")}>×</button>
            </span>
            {RADII.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRadius(r)}
                className={cn(
                  "rounded-full border px-2.5 py-1.5 text-xs transition-colors",
                  radius === r ? "border-primary bg-primary text-white" : "border-border bg-surface hover:border-text-muted"
                )}
              >
                {r < 1000 ? `${r} м` : `${r / 1000} км`}
              </button>
            ))}
          </>
        )}

        <span className="ml-auto text-sm text-text-secondary">
          На карте: <b className="font-mono">{filtered.length}</b>
        </span>
        <button
          type="button"
          className="btn-ghost !h-8 !px-3 !text-xs"
          onClick={() => router.push(`/catalog${category ? `?type=${category}` : ""}`)}
        >
          Открыть списком →
        </button>
      </div>

      {/* Карта */}
      <div className="relative flex-1">
        {error ? (
          <div className="h-full overflow-y-auto p-4">
            <p className="mb-3 rounded-card border border-border bg-surface p-3 text-sm text-text-secondary">
              {error} — доступен текстовый список адресов ({filtered.length} объектов):
            </p>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.slice(0, 60).map((p) => (
                <li key={p.id} className="rounded-card border border-border bg-surface p-3 text-sm">
                  <a href={`/property/${p.id}`} className="font-semibold text-primary hover:underline">{p.title}</a>
                  <p className="mt-1 text-xs text-text-secondary">{p.address || "Адрес уточняется"}{p.area ? ` · ${formatArea(p.area)}` : ""}</p>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div ref={mapRef} className="h-full w-full" role="application" aria-label="Карта объектов и метро Москвы" />
        )}
        {!ready && !error && (
          <div className="absolute inset-0 flex items-center justify-center bg-background text-text-secondary">
            Загружаем карту…
          </div>
        )}
        {ready && !metro && (
          <div className="pointer-events-none absolute bottom-4 left-4 max-w-xs rounded-card bg-surface/95 p-3 text-sm text-text-secondary shadow-card">
            Кликните по станции метро — покажем объекты в радиусе. Точки — объекты, кластеры — группы.
          </div>
        )}
      </div>
    </div>
  );
}
