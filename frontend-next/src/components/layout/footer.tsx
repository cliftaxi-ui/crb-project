import Image from "next/image";
import { ParallaxBg } from "@/components/ui/parallax-bg";
import Link from "next/link";
import { COMPANY_FACTS } from "@/lib/company-facts";

const columns = [
  {
    title: "Недвижимость",
    links: [
      { label: "Склады в аренду", href: "/catalog" },
      { label: "Склады на продажу", href: "/catalog?deal=sale" },
      { label: "Производство", href: "/catalog?type=production" },
      { label: "Карта складов", href: "/map" },
    ],
  },
  {
    title: "Услуги",
    links: [
      { label: "Аренда и продажа", href: "/services" },
      { label: "Консалтинг и оценка", href: "/services#consulting" },
      { label: "Сопровождение сделок", href: "/services#deals" },
      { label: "Юридические услуги", href: "/services#legal" },
    ],
  },
  {
    title: "Компания",
    links: [
      { label: "О компании", href: "/about" },
      { label: "Аналитика", href: "/analytics" },
      { label: "Блог", href: "/blog" },
      { label: "Контакты", href: "/contacts" },
    ],
  },
];

export function Footer() {
  return (
    <footer className="relative isolate bg-primary text-text-inverse">
      <ParallaxBg name="bg-footer" overlay="rgba(0,0,0,0.72)" />
      <div className="container-site py-12 lg:py-16">
        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2 space-y-4">
            <Link href="/" className="flex items-center gap-2">
              <Image
                src="/logo.jpg"
                alt=""
                width={443}
                height={288}
                className="h-[30px] w-auto rounded-btn bg-white p-0.5"
              />
              <span className="font-semibold">{COMPANY_FACTS.brand}</span>
            </Link>
            <p className="text-sm text-white/80 max-w-sm">
              Агентство складской и коммерческой недвижимости. Подбираем склады и производственные
              помещения в Москве и области с {COMPANY_FACTS.sinceYear} года.
            </p>
            <a href={COMPANY_FACTS.phoneHref} className="phone block text-xl font-semibold hover:text-[#ffb74d] transition-colors">
              {COMPANY_FACTS.phone}
            </a>
            <div className="flex gap-3 pt-1">
              <a href={COMPANY_FACTS.whatsapp} className="btn-ghost !text-white/80 hover:!text-white" aria-label="WhatsApp">WhatsApp</a>
              <a href={COMPANY_FACTS.telegram} className="btn-ghost !text-white/80 hover:!text-white" aria-label="Telegram">Telegram</a>
            </div>
            <address className="not-italic text-xs leading-relaxed text-white/75">
              {COMPANY_FACTS.legalName} · ИНН {COMPANY_FACTS.inn} · ОГРН {COMPANY_FACTS.ogrn}<br />
              {COMPANY_FACTS.address} · <a href={`mailto:${COMPANY_FACTS.email}`} className="underline">{COMPANY_FACTS.email}</a>
            </address>
          </div>

          {columns.map((col) => (
            <nav key={col.title} aria-label={col.title}>
              <h4 className="mb-4 text-sm font-semibold uppercase tracking-wide text-white/75">{col.title}</h4>
              <ul className="space-y-2.5">
                {col.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className="text-[15px] text-white/85 hover:text-[#ffb74d] transition-colors">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-10 border-t border-white/15 pt-6">
          <h4 className="mb-3 text-sm font-semibold uppercase tracking-wide text-white/75">Команда брокеров</h4>
          <ul className="flex flex-wrap gap-4">
            {COMPANY_FACTS.team.map((m) => (
              <li key={m.name} className="rounded-card border border-white/15 bg-white/5 px-4 py-3">
                <p className="font-semibold">{m.name}</p>
                <p className="text-xs text-white/80">{m.role} · {m.specialization}</p>
              </li>
            ))}
            <li className="flex items-center">
              <Link href="/about" className="text-sm text-[#ffb74d] underline">Подробнее о компании →</Link>
            </li>
          </ul>
        </div>

        <div className="mt-8 flex flex-col gap-3 border-t border-white/10 pt-6 text-sm text-white/75 sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} {COMPANY_FACTS.brand}. Все права защищены.</p>
          <div className="flex items-center gap-4">
            <Link href="/terms" className="hover:text-white transition-colors">Условия использования</Link>
            <Link href="/privacy" className="hover:text-white transition-colors">Политика конфиденциальности</Link>
            <Link href="/admin" className="hover:text-white transition-colors">Вход для брокера</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
