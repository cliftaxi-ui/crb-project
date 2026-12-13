"use client";

import { useEffect, useState } from "react";

// Простой A/B-сплит: вариант фиксируется в cookie на 90 дней.
// Результаты уходят в Яндекс.Метрику целями ab_<test>_<variant>.

declare global {
  interface Window {
    ym?: (counterId: number, action: string, ...args: unknown[]) => void;
  }
}

const METRIKA_ID = process.env.NEXT_PUBLIC_METRIKA_ID
  ? Number(process.env.NEXT_PUBLIC_METRIKA_ID)
  : null;

export function reachGoal(goal: string) {
  if (METRIKA_ID && typeof window !== "undefined" && window.ym) {
    window.ym(METRIKA_ID, "reachGoal", goal);
  }
}

function readCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

function writeCookie(name: string, value: string, days = 90) {
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

/**
 * Возвращает вариант теста ("A" | "B"). До монтирования — null
 * (рендерите вариант A как дефолт, чтобы не было мигания у ботов/SSR).
 */
export function useAbVariant(testId: string): "A" | "B" | null {
  const [variant, setVariant] = useState<"A" | "B" | null>(null);

  useEffect(() => {
    const cookieName = `ab_${testId}`;
    let v = readCookie(cookieName) as "A" | "B" | null;
    if (v !== "A" && v !== "B") {
      v = Math.random() < 0.5 ? "A" : "B";
      writeCookie(cookieName, v);
      // Фиксируем распределение один раз при назначении
      reachGoal(`ab_${testId}_assigned_${v}`);
    }
    setVariant(v);
  }, [testId]);

  return variant;
}

export function trackVariantImpression(testId: string, variant: "A" | "B") {
  reachGoal("variant_impression");
  reachGoal(`ab_${testId}_impression_${variant}`);
}

export function trackVariantConversion(testId: string, variant: "A" | "B") {
  reachGoal("variant_conversion");
  reachGoal(`ab_${testId}_conversion_${variant}`);
}
