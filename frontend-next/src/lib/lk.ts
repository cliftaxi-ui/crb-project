"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const KEYS = {
  favorites: "lk:favorites",
  history: "lk:history",
  subscriptions: "lk:subscriptions",
  compare: "lk:compare",
  saved_searches: "lk:saved_searches",
  notify_settings: "lk:notify_settings",
} as const;

export interface HistoryEntry {
  id: string;
  at: number;
}

export interface Subscription {
  id: string;
  district?: string;
  areaTo?: number;
  deal: "rent" | "sale";
  createdAt: number;
}

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write<T>(key: string, value: T) {
  localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new CustomEvent("lk:change", { detail: key }));
}

export function useLkStorage<T>(key: keyof typeof KEYS, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(initial);

  useEffect(() => {
    setValue(read(KEYS[key], initial));
    const onChange = (e: Event) => {
      if ((e as CustomEvent).detail === KEYS[key]) setValue(read(KEYS[key], initial));
    };
    window.addEventListener("lk:change", onChange);
    return () => window.removeEventListener("lk:change", onChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const set = useCallback(
    (v: T | ((prev: T) => T)) => {
      const next = typeof v === "function" ? (v as (prev: T) => T)(read(KEYS[key], initial)) : v;
      write(KEYS[key], next);
      setValue(next);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key]
  );

  return [value, set];
}

// Общая синхронизация списка с БД для авторизованных пользователей сайта.
// Для гостей всё продолжает храниться в localStorage без сетевых ошибок.
function useServerSync(key: "favorites" | "compare", endpoint: "/api/favorites" | "/api/compare", maxItems: number) {
  const loggedIn = useRef(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = await fetch("/api/auth/me", { credentials: "same-origin" }).then((r) => r.json());
        if (!me?.user || cancelled) return;
        loggedIn.current = true;
        const local = read<string[]>(KEYS[key], []);
        const remoteRes = await fetch(endpoint, { credentials: "same-origin" });
        if (!remoteRes.ok || cancelled) return;
        const remoteData = await remoteRes.json();
        const remote: string[] = Array.isArray(remoteData[key]) ? remoteData[key].map(String) : [];
        const merged = Array.from(new Set([...remote, ...local])).slice(0, maxItems);
        write(KEYS[key], merged);
        await fetch(endpoint, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [key]: merged }),
        });
      } catch {
        // Офлайн/гость: localStorage остаётся источником истины.
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, endpoint]);

  const push = useCallback(
    (next: string[]) => {
      if (!loggedIn.current) return;
      fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [key]: next.slice(0, maxItems) }),
      }).catch(() => {});
    },
    [key, endpoint, maxItems]
  );

  return push;
}

export function useFavorites() {
  const [favorites, setFavorites] = useLkStorage<string[]>("favorites", []);
  const push = useServerSync("favorites", "/api/favorites", 500);
  const toggle = useCallback(
    (id: string | number) => {
      const s = String(id);
      setFavorites((prev) => {
        const next = prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s];
        push(next);
        return next;
      });
    },
    [setFavorites, push]
  );
  return { favorites, toggle, isFavorite: (id: string | number) => favorites.includes(String(id)) };
}

export const MAX_COMPARE = 5;

export function useCompare() {
  const [compare, setCompare] = useLkStorage<string[]>("compare", []);
  const push = useServerSync("compare", "/api/compare", MAX_COMPARE);
  const setAll = useCallback(
    (ids: string[]) => {
      const next = Array.from(new Set(ids.map(String))).slice(0, MAX_COMPARE);
      setCompare(next);
      push(next);
    },
    [setCompare, push]
  );
  const toggle = useCallback(
    (id: string | number) => {
      const s = String(id);
      setCompare((prev) => {
        const next = prev.includes(s) ? prev.filter((x) => x !== s) : prev.length >= MAX_COMPARE ? prev : [...prev, s];
        push(next);
        return next;
      });
    },
    [setCompare, push]
  );
  return { compare, toggle, setAll, isCompared: (id: string | number) => compare.includes(String(id)) };
}

export function addToHistory(id: string | number) {
  const s = String(id);
  const history = read<HistoryEntry[]>(KEYS.history, []).filter((e) => e.id !== s);
  history.unshift({ id: s, at: Date.now() });
  write(KEYS.history, history.slice(0, 50));
}

export function useHistory() {
  return useLkStorage<HistoryEntry[]>("history", []);
}

export function useSubscriptions() {
  return useLkStorage<Subscription[]>("subscriptions", []);
}
