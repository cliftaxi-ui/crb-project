"use client";

import { useEffect, useState } from "react";

export function AgentsDashboardLink() {
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/is-broker", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d?.allowed) setAllowed(true); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  if (!allowed) return null;

  return (
    <a
      href="/admin/agents"
      target="_blank"
      rel="noopener noreferrer"
      className="hidden items-center gap-1.5 rounded-btn border border-white/25 bg-white/10 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/20 sm:inline-flex"
      aria-label="Открыть дашборд агентов (в новой вкладке)"
      title="Дашборд агентов «Владимир 2.0»"
    >
      <span aria-hidden="true">📊</span>
      <span>Агенты</span>
    </a>
  );
}
