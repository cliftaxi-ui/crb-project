"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatArea, formatPrice, type Property } from "@/lib/property";
import { cn } from "@/lib/utils";

export function CompareTable({
  properties,
  onRemove,
  onClear,
}: {
  properties: Property[];
  onRemove: (id: string | number) => void;
  onClear: () => void;
}) {
  const [onlyDiffs, setOnlyDiffs] = useState(false);
  const minPrice = Math.min(...properties.map((p) => p.pricePerM2 ?? Infinity));
  const maxArea = Math.max(...properties.map((p) => p.area ?? 0));
  const maxHeight = Math.max(...properties.map((p) => p.ceilingHeight ?? 0));
  const minMkad = Math.min(...properties.map((p) => Number(p.distanceFromMkad?.match(/[\d.,]+/)?.[0]?.replace(",", ".")) || Infinity));

  const rows = useMemo(() => {
    const all: { key: string; label: string; value: (p: Property) => string; render?: (p: Property) => React.ReactNode; best?: (p: Property) => boolean }[] = [
      { key: "price", label: "Цена", value: (p) => (p.pricePerM2 ? `${p.pricePerM2.toLocaleString("ru-RU")} ₽/м²/мес` : formatPrice(p.price)), best: (p) => Number.isFinite(minPrice) && p.pricePerM2 === minPrice },
      { key: "area", label: "Площадь", value: (p) => formatArea(p.area) || "—", best: (p) => maxArea > 0 && p.area === maxArea },
      { key: "height", label: "Высота потолков", value: (p) => (p.ceilingHeight ? `${p.ceilingHeight} м` : "—"), best: (p) => maxHeight > 0 && p.ceilingHeight === maxHeight },
      { key: "mkad", label: "Расстояние до МКАД", value: (p) => p.distanceFromMkad ?? "—", best: (p) => Number.isFinite(minMkad) && Number(p.distanceFromMkad?.match(/[\d.,]+/)?.[0]?.replace(",", ".")) === minMkad },
      { key: "class", label: "Класс", value: (p) => p.propertyClass ?? "—", render: (p) => (p.propertyClass ? <Badge variant="outline">{p.propertyClass}</Badge> : "—") },
      { key: "district", label: "Район", value: (p) => p.district ?? "—" },
      { key: "address", label: "Адрес", value: (p) => p.address ?? "—", render: (p) => <span className="text-sm">{p.address ?? "—"}</span> },
    ];
    if (!onlyDiffs) return all;
    return all.filter((r) => new Set(properties.map((p) => r.value(p))).size > 1);
  }, [properties, onlyDiffs, minPrice, maxArea, maxHeight, minMkad]);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[#b93c00]" checked={onlyDiffs} onChange={(e) => setOnlyDiffs(e.target.checked)} />
          Только различия
        </label>
        <Button variant="ghost" size="sm" onClick={onClear}>Очистить сравнение</Button>
      </div>
      <div className="overflow-x-auto rounded-card border border-border bg-surface">
        <table className="w-full min-w-[640px] text-left">
          <caption className="sr-only">Сравнение характеристик выбранных объектов недвижимости</caption>
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className="p-4 text-sm font-medium text-text-secondary">Параметр</th>
              {properties.map((p) => (
                <th key={p.id} scope="col" className="p-4 align-top">
                  <Link href={`/property/${p.id}`} className="font-semibold hover:text-accent line-clamp-2">
                    {p.title}
                  </Link>
                  <button type="button" className="mt-1 block text-xs text-text-muted hover:text-error print:hidden" onClick={() => onRemove(p.id)}>
                    Убрать из сравнения
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-b border-border-light last:border-0">
                <th scope="row" className="p-4 text-sm font-normal text-text-secondary">{row.label}</th>
                {properties.map((p) => {
                  const isBest = row.best?.(p);
                  return (
                    <td key={p.id} className={cn("p-4 font-mono text-[15px]", isBest && "bg-success-bg font-semibold text-success")}>
                      {row.render ? row.render(p) : row.value(p)}
                      {isBest && <span className="ml-1.5 text-xs font-sans" aria-label="Лучший показатель">★</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
