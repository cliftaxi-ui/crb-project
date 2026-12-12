import type { Metadata } from "next";
import Image from "next/image";

export const metadata: Metadata = {
  title: "Отзывы об аренде складов через ЦРБ — Центр Развития Бизнеса",
  description:
    "Отзывы арендаторов и собственников о работе агентства коммерческой недвижимости ЦРБ: подбор складов и производств в Москве и области.",
  alternates: { canonical: "https://vip-makler.online/reviews" },
};

export const revalidate = 300;

import { getReviews } from "@/lib/reviews";

export default async function ReviewsPage() {
  const reviews = await getReviews();
  const avg = reviews.length
    ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10
    : 0;
  const reviewLd = {
    "@context": "https://schema.org",
    "@type": "RealEstateAgent",
    name: "Центр Развития Бизнеса",
    url: "https://vip-makler.online",
    ...(reviews.length
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: avg,
            reviewCount: reviews.length,
            bestRating: 5,
            worstRating: 1,
          },
          review: reviews.map((r) => ({
            "@type": "Review",
            author: { "@type": "Person", name: r.client_name },
            datePublished: (r.review_date || r.created_at).slice(0, 10),
            reviewBody: r.text,
            reviewRating: { "@type": "Rating", ratingValue: r.rating, bestRating: 5, worstRating: 1 },
          })),
        }
      : {}),
  };

  return (
    <main className="container-site py-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(reviewLd) }} />
      <h1 className="mb-2 text-3xl font-bold">Отзывы об аренде складов через ЦРБ</h1>
      <p className="mb-3 text-text-secondary">
        Каждый отзыв оставлен клиентом после закрытой сделки и опубликован с его согласия.
      </p>
      {reviews.some((r) => r.is_sample) && (
        <p className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          Отзывы с пометкой «Пример» — демонстрационные заглушки структуры. Они заменяются реальными отзывами клиентов через админ-панель.
        </p>
      )}
      {reviews.length ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {reviews.map((r) => (
            <article key={r.id} className="rounded-card border border-border bg-surface p-5">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  {r.photo_url ? (
                    <Image src={r.photo_url} alt={`Фото: ${r.client_name}`} width={48} height={48} className="h-12 w-12 rounded-full object-cover" />
                  ) : (
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#1b5e20] text-sm font-semibold text-white" aria-hidden="true">
                      {r.client_name.slice(0, 1)}
                    </span>
                  )}
                  <div>
                    <span className="font-semibold">{r.client_name}</span>
                    {r.is_sample && (
                      <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Пример</span>
                    )}
                    {r.author_company && <p className="text-xs text-text-secondary">{r.author_company}</p>}
                    <p className="text-[11px] text-text-muted">Отзыв клиента</p>
                  </div>
                </div>
                <span className="shrink-0 text-[#ff6f00]" aria-label={`Оценка ${r.rating} из 5`}>
                  {"★".repeat(r.rating)}{"☆".repeat(5 - r.rating)}
                </span>
              </div>
              <p className="mb-3 whitespace-pre-line text-sm text-text-secondary">{r.text}</p>
              {r.reply_text && (
                <div className="rounded-lg bg-gray-50 p-3 text-sm">
                  <span className="font-semibold">Ответ ЦРБ:</span> {r.reply_text}
                </div>
              )}
              <div className="mt-3 flex items-center justify-between text-xs text-gray-500">
                <time>{new Date(r.review_date || r.created_at).toLocaleDateString("ru-RU")}</time>
                {r.case_id && <a href={`/cases`} className="font-medium text-[#1b5e20] hover:underline">Смотреть кейс →</a>}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <p className="text-text-secondary">
          Пока нет опубликованных отзывов с подтверждённым согласием клиента. Посмотрите <a href="/cases" className="underline">реальные кейсы</a> или расскажите брокеру о своей сделке — опубликуем отзыв только с вашего согласия.
        </p>
      )}
    </main>
  );
}
