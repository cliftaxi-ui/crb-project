import type { MetadataRoute } from "next";
import { getProperties } from "@/lib/api";
import { articles } from "@/lib/articles";

const SITE_URL = "https://vip-makler.online";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const properties = await getProperties();

  const districtSlugs = ["krasnogorsk","khimki","zelenograd","istra","solnechnogorsk","volokolamsk","klin","zvenigorod","odintsovo","nahabino","dedovsk","tushino","mitino","svetlye-gory","brehovo","yurlovo","snegiri","putilkovo","aristovo","pavlovskaya-sloboda"];
  const tipSlugs = ["sklady","proizvodstva","avtoservisy","pischevye-proizvodstva","tsody"];

  const staticPages: MetadataRoute.Sitemap = [
    { path: "", priority: 1, changeFrequency: "daily" as const },
    { path: "/catalog", priority: 0.9, changeFrequency: "hourly" as const },
    { path: "/map", priority: 0.8, changeFrequency: "daily" as const },
    { path: "/metro", priority: 0.7, changeFrequency: "weekly" as const },
    { path: "/analytics", priority: 0.6, changeFrequency: "weekly" as const },
    { path: "/blog", priority: 0.7, changeFrequency: "daily" as const },
    { path: "/about", priority: 0.5, changeFrequency: "monthly" as const },
    { path: "/services", priority: 0.6, changeFrequency: "monthly" as const },
    { path: "/contacts", priority: 0.5, changeFrequency: "monthly" as const },
    { path: "/terms", priority: 0.3, changeFrequency: "yearly" as const },
    { path: "/sitemap", priority: 0.4, changeFrequency: "weekly" as const },
  ].map((p) => ({
    url: `${SITE_URL}${p.path}`,
    lastModified: new Date(),
    changeFrequency: p.changeFrequency,
    priority: p.priority,
  }));

  const propertyPages: MetadataRoute.Sitemap = properties.map((p) => ({
    url: `${SITE_URL}/property/${p.slug ?? p.id}`,
    lastModified: p.publishedAt ? new Date(p.publishedAt) : new Date(),
    changeFrequency: "daily",
    priority: 0.8,
  }));

  const blogPages: MetadataRoute.Sitemap = articles.map((a) => ({
    url: `${SITE_URL}/blog/${a.slug}`,
    lastModified: new Date(a.publishedAt),
    changeFrequency: "weekly",
    priority: 0.6,
  }));

  return [
    ...districtSlugs.map((slug) => ({ url: `${SITE_URL}/sklady/arenda/${slug}/`, lastModified: new Date(), changeFrequency: "daily" as const, priority: 0.9 })),
    ...tipSlugs.map((slug) => ({ url: `${SITE_URL}/tipy/${slug}/`, lastModified: new Date(), changeFrequency: "daily" as const, priority: 0.8 })),...staticPages, ...propertyPages, ...blogPages];
}
