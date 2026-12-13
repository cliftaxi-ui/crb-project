"use client";

import Image from "next/image";
import { HeroSlideshow } from "@/components/ui/hero-slideshow";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Stats } from "@/components/home/stats";
import { COMPANY_FACTS } from "@/lib/company-facts";
import type { SiteStats } from "@/lib/api";
import { cn } from "@/lib/utils";

const SLIDE_INTERVAL_MS = 6000;

// HERO: полноэкранный градиент (тёмно-синий → синий), кроссфейд-слайдер фото
// объектов из базы, два CTA и счётчики, синхронизированные с БД через /api/stats.
export function Hero({ photos, stats }: { photos: string[]; stats?: SiteStats }) {
  const [index, setIndex] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (reducedMotion || photos.length < 2) return;
    const id = window.setInterval(
      () => setIndex((prev) => (prev + 1) % photos.length),
      SLIDE_INTERVAL_MS
    );
    return () => window.clearInterval(id);
  }, [photos.length, reducedMotion]);

  return (
    <section className="relative isolate flex min-h-[calc(100vh-72px)] items-center overflow-hidden bg-gradient-to-br from-[#0d2810] via-[#14401a] to-[#1b5e20]">
      <HeroSlideshow />

      <div className="container-site relative z-10 py-16 lg:py-24">
        <Image
          src="/logo.jpg"
          alt="Центр Развития Бизнеса"
          width={443}
          height={288}
          priority
          className="mb-6 h-20 w-auto rounded-btn bg-white p-1"
        />

        <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-4 py-1.5 text-xs font-medium text-white/85 backdrop-blur-sm">
          <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
          Москва и Московская область · работаем с 2011 года
        </p>

        <h1 className="max-w-4xl text-3xl font-bold leading-[1.12] text-text-inverse sm:text-4xl lg:text-6xl">
          Аренда складов и производственных помещений <span className="text-[#ffb74d]">в Москве и области</span> от собственников
        </h1>

        <p className="mt-5 max-w-2xl text-base text-white/80 sm:text-lg">
          {(stats?.active ?? 257).toLocaleString("ru-RU")} активных объектов в Москве и области. Без комиссии для арендатора.
        </p>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
          <a href="#lead-request" className="btn-primary--xl w-full sm:w-auto">
            Подобрать объект
          </a>
          <Link
            href="/catalog"
            className="btn h-14 w-full rounded-[10px] border-2 border-white/60 px-8 text-lg font-semibold text-text-inverse transition-colors hover:border-white hover:bg-white/10 sm:w-auto"
          >
            Каталог
          </Link>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-card border border-white/15 bg-black/20 px-4 py-3 text-xs text-white/90 backdrop-blur-sm sm:text-sm">
          <span>✓ Работаем с {COMPANY_FACTS.sinceYear} года</span>
          <span>✓ {stats?.active ?? 0} активных объектов в базе</span>
          <span>✓ Договор с юрлицом: ИНН {COMPANY_FACTS.inn} · ОГРН {COMPANY_FACTS.ogrn}</span>
        </div>

        <Stats className="mt-10 max-w-3xl" initialStats={stats} />

        {photos.length > 1 && (
          <div className="mt-8 flex items-center gap-2" role="tablist" aria-label="Фотографии объектов">
            {photos.map((src, i) => (
              <button
                key={src}
                type="button"
                role="tab"
                aria-selected={i === index}
                aria-label={`Фото ${i + 1}`}
                onClick={() => setIndex(i)}
                className={cn(
                  "h-1.5 rounded-full transition-all duration-300",
                  i === index ? "w-8 bg-accent" : "w-4 bg-white/40 hover:bg-white/70"
                )}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
