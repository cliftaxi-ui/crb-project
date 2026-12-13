import type { Metadata } from "next";
import { AiPromo } from "@/components/home/ai-promo";
import { Hero } from "@/components/home/hero";
import { ParallaxBg } from "@/components/ui/parallax-bg";
import { LeadRequestForm } from "@/components/home/lead-request-form";
import { MapSection } from "@/components/home/map-section";
import { PopularProperties } from "@/components/home/popular-properties";
import { PriceCalculator } from "@/components/home/price-calculator";
import { Testimonials } from "@/components/home/testimonials";
import { WhyUs } from "@/components/home/why-us";
import { getReviews } from "@/lib/reviews";
import { getProperties, getSiteStats, toMapItem } from "@/lib/api";

// Страница собирается статически и обновляется раз в 5 минут (см. revalidate в lib/api).
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Склады и производства в аренду от собственника — Центр Развития Бизнеса",
  description:
    "Более 400 объектов в Москве и области. Аренда складов и производственных помещений без комиссии для арендатора. Подбор под бюджет за 24 часа.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Склады и производства в аренду от собственника",
    description: "Более 400 объектов в Москве и области. Без комиссии для арендатора.",
    type: "website",
  },
};

// Schema.org: организация (агентство недвижимости) для главной страницы.
const organizationLd = {
  "@context": "https://schema.org",
  "@type": "RealEstateAgent",
  name: "Центр Развития Бизнеса",
  url: "https://vip-makler.online",
  logo: "https://vip-makler.online/logo.jpg",
  telephone: "+7 (977) 800-19-81",
  areaServed: "Москва и Московская область",
  address: {
    "@type": "PostalAddress",
    addressLocality: "Москва",
    addressCountry: "RU",
  },
  sameAs: ["https://t.me/vipmakler", "https://wa.me/79778001981"],
};

export default async function Home() {
  const [properties, stats, latestReviews] = await Promise.all([
    getProperties(),
    getSiteStats(),
    getReviews(3),
  ]);

  // Фоновые фото hero: первые 5 уникальных фотографий из базы.
  const heroPhotos = Array.from(
    new Set(
      properties
        .map((p) => p.photos?.[0])
        .filter((photo): photo is string => Boolean(photo))
    )
  ).slice(0, 5);

  // Популярные объекты: приоритет — позиции с фото, ротация по дню года.
  const withPhotos = properties.filter((p) => (p.photos?.length ?? 0) > 0 && !/placeholder|no-photo|default|\.svg/i.test(p.photos![0]));
  const pool = withPhotos.length >= 6 ? withPhotos : properties;
  const dayOfYear = Math.floor(
    (Date.now() - new Date(new Date().getFullYear(), 0, 0).getTime()) / 864e5
  );
  const offset = pool.length > 6 ? (dayOfYear * 6) % pool.length : 0;
  const featured = Array.from({ length: Math.min(6, pool.length) }, (_, i) => pool[(offset + i) % pool.length]);

  // Минимальные объекты для карты: без описаний и служебных полей,
  // категория предвычислена — фильтр по типу работает без description.
  const mapItems = properties.map(toMapItem);

  return (
    <main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationLd) }}
      />

      {/* 1. Hero: градиент, слайдер фото, CTA, счётчики из БД (SSR) */}
      <Hero photos={heroPhotos} stats={stats} />

      {/* 2. Интерактивная карта с фильтрами по типу */}
      <MapSection properties={mapItems} />

      {/* 3. Калькулятор стоимости аренды */}
      <div className="relative isolate">
        <ParallaxBg name="bg-services" overlay="rgba(0,0,0,0.62)" />
        <div className="[&_h2]:text-white [&_p]:text-white/85 [&_.text-accent-btn]:text-[#ffb066]"><PriceCalculator /></div>
      </div>

      {/* 4. Почему мы */}
      <div className="relative isolate bg-primary">
        <ParallaxBg name="bg-whyus" overlay="rgba(27,94,32,0.82)" />
        <div className="[&_h2]:text-white [&_p]:text-white/85 [&_.text-accent-btn]:text-[#ffb066]"><WhyUs /></div>
      </div>

      {/* 5. Популярные объекты 3×2 */}
      <div className="relative isolate">
        <ParallaxBg name="bg-catalog" overlay="rgba(0,0,0,0.55)" />
        <div className="[&_h2]:text-white [&_p]:text-white/85 [&_.text-accent-btn]:text-[#ffb066]"><PopularProperties properties={featured} /></div>
      </div>

      {/* 6. Отзывы клиентов (3 последних одобренных из БД) */}
      <div className="relative isolate">
        <ParallaxBg name="bg-reviews" overlay="rgba(27,94,32,0.86)" />
        <div className="[&_h2]:text-white [&_h3]:text-white [&_p]:text-white/90 [&_.text-accent-btn]:text-[#ffb066]"><Testimonials reviews={latestReviews} /></div>
      </div>

      {/* AI-помощник (сохранён из прежней версии страницы) */}
      <AiPromo />

      {/* 7. Форма заявки → /api/leads */}
      <LeadRequestForm />
    </main>
  );
}
