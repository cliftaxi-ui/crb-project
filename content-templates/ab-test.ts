// P06-12: детерминированный серверный A/B bucketing без утечки в canonical.
export type AbVariant = "A" | "B";
export function assignVariant(seed: string, experiment = "hero_h1_v1"): AbVariant {
  let h = 2166136261;
  const s = `${experiment}:${seed}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 2 === 0 ? "A" : "B";
}
export const HERO_COPY: Record<AbVariant, { title: string; metric: string }> = {
  A: { title: "Аренда складов и производственных помещений в Москве и области от собственников", metric: "lead_success" },
  B: { title: "Склады и производства от собственников — подбор за 24 часа", metric: "lead_success" },
};
