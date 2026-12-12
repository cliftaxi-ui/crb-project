"use client";

import { useEffect } from "react";

// P01-06: неблокирующий сбор Core Web Vitals через нативный PerformanceObserver.
// Не собирает ПДн и query-параметры — только маршрут без ? и #.
export function RumBeacon() {
  useEffect(() => {
    const metrics: Record<string, number> = {};
    const route = window.location.pathname.slice(0, 120);
    const release = document.querySelector<HTMLMetaElement>('meta[name="release"]')?.content || "next";
    const device = window.matchMedia("(max-width: 768px)").matches ? "mobile" : "desktop";

    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav && nav.responseStart > 0) metrics["TTFB"] = Math.round(nav.responseStart);

    const observers: PerformanceObserver[] = [];
    try {
      const lcp = new PerformanceObserver((list) => {
        const last = list.getEntries().at(-1);
        if (last) metrics["LCP"] = Math.round(last.startTime);
      });
      lcp.observe({ type: "largest-contentful-paint", buffered: true });
      observers.push(lcp);
    } catch { /* старый браузер */ }

    let cls = 0;
    try {
      const layout = new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & { hadRecentInput?: boolean; value?: number })[]) {
          if (!e.hadRecentInput) cls += e.value || 0;
        }
        metrics["CLS"] = Math.round(cls * 10000) / 10000;
      });
      layout.observe({ type: "layout-shift", buffered: true });
      observers.push(layout);
    } catch { /* ignore */ }

    let maxInp = 0;
    try {
      const inp = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.duration > maxInp) maxInp = e.duration;
        }
        if (maxInp > 0) metrics["INP"] = Math.round(maxInp);
      });
      inp.observe({ type: "event", buffered: true, durationThreshold: 40 } as PerformanceObserverInit);
      observers.push(inp);
    } catch { /* ignore */ }

    const flush = () => {
      for (const name of Object.keys(metrics)) {
        const value = metrics[name]
        const body = JSON.stringify({ name, value, route, device, release });
        if (navigator.sendBeacon) {
          navigator.sendBeacon("/api/rum", new Blob([body], { type: "application/json" }));
        } else {
          fetch("/api/rum", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
        }
      }
      for (const k of Object.keys(metrics)) delete metrics[k];
    };
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      observers.forEach((o) => o.disconnect());
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
    };
  }, []);

  return null;
}
