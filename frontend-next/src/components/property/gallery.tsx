"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { PhotoPlaceholder } from "@/components/ui/photo-placeholder";
import { cn } from "@/lib/utils";

function usable(src?: string): src is string {
  return Boolean(src && !src.includes("/placeholders/") && !src.endsWith("/warehouse.webp"));
}

export function Gallery({
  photos,
  title,
  requestPhotosHref = "#lead-form",
}: {
  photos: string[];
  title: string;
  requestPhotosHref?: string;
}) {
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const [lightbox, setLightbox] = useState(false);
  const [zoom, setZoom] = useState(1);
  const valid = photos.filter(usable);
  const visible = valid.filter((src) => !failed.has(src));

  const closeLightbox = useCallback(() => {
    setLightbox(false);
    setZoom(1);
  }, []);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeLightbox();
      if (e.key === "ArrowLeft") setActive((i) => (i - 1 + visible.length) % visible.length);
      if (e.key === "ArrowRight") setActive((i) => (i + 1) % visible.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox, visible.length, closeLightbox]);

  if (visible.length === 0) {
    return (
      <div className="aspect-video overflow-hidden rounded-card border border-border">
        <PhotoPlaceholder actionHref={requestPhotosHref} className="min-h-full" />
      </div>
    );
  }

  const safeActive = Math.min(active, visible.length - 1);
  const markFailed = (src: string) => {
    setFailed((prev) => new Set(prev).add(src));
    setActive(0);
  };

  return (
    <div className="space-y-3">
      <div className="group relative aspect-video overflow-hidden rounded-card bg-border-light">
        <Image
          key={visible[safeActive]}
          src={visible[safeActive]}
          alt={`${title} — фото ${safeActive + 1}`}
          fill
          priority={safeActive === 0}
          fetchPriority={safeActive === 0 ? "high" : "auto"}
          sizes="(max-width: 1024px) 100vw, 66vw"
          className="object-cover"
          onError={() => markFailed(visible[safeActive])}
        />
        <button
          type="button"
          className="absolute inset-0 z-0 cursor-zoom-in"
          aria-label="Открыть фото в полном размере с зумом"
          onClick={() => { setZoom(1); setLightbox(true); }}
        />
        <button
          type="button"
          className="absolute right-3 top-3 z-10 rounded-full bg-black/70 px-3 py-1 text-xs text-white"
          onClick={() => { setZoom(1); setLightbox(true); }}
        >
          🔍 Увеличить
        </button>
        {visible.length > 1 && (
          <>
            <button
              type="button"
              className="absolute left-3 top-1/2 z-10 -translate-y-1/2 btn-icon bg-white/90 backdrop-blur-sm"
              aria-label="Предыдущее фото"
              onClick={(e) => { e.stopPropagation(); setActive((i) => (i - 1 + visible.length) % visible.length); }}
            >
              ←
            </button>
            <button
              type="button"
              className="absolute right-3 top-1/2 z-10 -translate-y-1/2 btn-icon bg-white/90 backdrop-blur-sm"
              aria-label="Следующее фото"
              onClick={(e) => { e.stopPropagation(); setActive((i) => (i + 1) % visible.length); }}
            >
              →
            </button>
            <span className="absolute bottom-3 right-3 rounded-full bg-black/60 px-3 py-1 text-xs text-white font-mono">
              {safeActive + 1} / {visible.length}
            </span>
          </>
        )}
      </div>
      {visible.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Миниатюры фото">
          {visible.map((src, i) => (
            <button
              key={src + i}
              type="button"
              role="tab"
              aria-label={`Фото ${i + 1}`}
              aria-selected={i === safeActive}
              onClick={() => setActive(i)}
              className={cn(
                "h-16 w-24 shrink-0 overflow-hidden rounded-btn border-2 transition-colors",
                i === safeActive ? "border-accent" : "border-transparent opacity-70 hover:opacity-100"
              )}
            >
              <div className="relative h-full w-full">
                <Image src={src} alt="" fill loading="lazy" sizes="96px" className="object-cover" onError={() => markFailed(src)} />
              </div>
            </button>
          ))}
        </div>
      )}

      {lightbox && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/90 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${title} — просмотр фото`}
          onClick={closeLightbox}
        >
          <button type="button" className="absolute right-4 top-4 rounded-full bg-white/15 px-4 py-2 text-white" onClick={closeLightbox} aria-label="Закрыть">✕</button>
          <div className="absolute left-1/2 top-4 z-10 flex -translate-x-1/2 gap-2">
            <button type="button" className="rounded bg-white/15 px-3 py-1.5 text-white" onClick={(e) => { e.stopPropagation(); setZoom((z) => Math.max(1, z - 0.5)); }} aria-label="Уменьшить">−</button>
            <span className="rounded bg-white/15 px-3 py-1.5 text-sm text-white">{Math.round(zoom * 100)}%</span>
            <button type="button" className="rounded bg-white/15 px-3 py-1.5 text-white" onClick={(e) => { e.stopPropagation(); setZoom((z) => Math.min(4, z + 0.5)); }} aria-label="Увеличить">+</button>
          </div>
          <div
            className="relative h-full max-h-[85vh] w-full max-w-6xl overflow-auto"
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => setZoom((z) => Math.min(4, Math.max(1, z + (e.deltaY < 0 ? 0.25 : -0.25))))}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={visible[safeActive]}
              alt={`${title} — фото ${safeActive + 1}`}
              className="mx-auto max-h-[85vh] w-auto select-none object-contain transition-transform duration-150"
              style={{ transform: `scale(${zoom})`, cursor: zoom > 1 ? "grab" : "zoom-in" }}
              onClick={() => setZoom((z) => (z > 1 ? 1 : 2))}
              draggable={false}
            />
          </div>
        </div>
      )}
    </div>
  );
}
