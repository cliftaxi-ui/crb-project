"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CompareTable } from "@/components/compare/compare-table";
import { MAX_COMPARE, useCompare } from "@/lib/lk";
import type { Property } from "@/lib/property";

export function CompareClient({ properties }: { properties: Property[] }) {
  const { compare, toggle: toggleCompare, isCompared, setAll } = useCompare();
  const [sharedIds, setSharedIds] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);
  const loading = properties.length === 0;

  useEffect(() => {
    const ids = new URLSearchParams(window.location.search).get("ids");
    if (ids) {
      const list = ids.split(",").map((s) => s.trim()).filter(Boolean).slice(0, MAX_COMPARE);
      setSharedIds(list);
      setAll(list);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const byId = useMemo(() => new Map(properties.map((p) => [String(p.id), p])), [properties]);
  const compareProps = (sharedIds ?? compare).map((id) => byId.get(id)).filter(Boolean) as Property[];

  const share = async () => {
    const url = `${window.location.origin}/compare?ids=${compareProps.map((p) => p.id).join(",")}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt("Скопируйте ссылку на сравнение:", url);
    }
  };

  return (
    <div className="container-site py-10">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-3xl font-bold lg:text-4xl">Сравнение объектов</h1>
          <p className="mt-2 text-text-secondary">
            Выбрано {compare.length} из {MAX_COMPARE}. Лучшие значения (минимальная ставка, максимальная площадь и высота, минимальное расстояние до МКАД) подсвечены зелёным.
          </p>
        </div>
        {compareProps.length >= 2 && (
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={share}>{copied ? "✓ Скопировано" : "🔗 Поделиться"}</button>
            <button type="button" className="btn-secondary" onClick={() => window.print()}>📄 PDF / Печать</button>
          </div>
        )}
      </div>
      {loading ? (
        <p className="text-text-secondary">Загружаем данные для сравнения…</p>
      ) : compareProps.length < 2 ? (
        <div className="rounded-card border border-border bg-surface p-10 text-center">
          <p className="mb-4 text-text-secondary">
            Для сравнения отметьте чекбоксом «Сравнить» от 2 до {MAX_COMPARE} объектов в каталоге или в избранном.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/catalog" className="btn-primary">Перейти в каталог</Link>
            <Link href="/favorites" className="btn-secondary">Открыть избранное ({compare.length})</Link>
          </div>
        </div>
      ) : (
        <CompareTable properties={compareProps} onRemove={(id) => toggleCompare(id)} onClear={() => compareProps.forEach((p) => isCompared(p.id) && toggleCompare(p.id))} />
      )}
    </div>
  );
}
