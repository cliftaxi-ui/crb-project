import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import dynamic from "next/dynamic";
import { Metrika } from "@/components/metrika";
import { AskWidget } from "@/components/ask-widget";
import { CookieConsent } from "@/components/ui/cookie-consent";
import { BackToTop } from "@/components/ui/back-to-top";

const SwRegister = dynamic(() => import("@/components/ui/sw-register").then((m) => m.SwRegister), { ssr: false });
const RumBeacon = dynamic(() => import("@/components/ui/rum-beacon").then((m) => m.RumBeacon), { ssr: false });
const AiChat = dynamic(() => import("@/components/ai-chat").then((m) => m.AiChat), { ssr: false });

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin", "cyrillic"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains",
  display: "swap",
});


const orgLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "Центр Развития Бизнеса",
  url: "https://vip-makler.online",
  logo: "https://vip-makler.online/images/logo-crb.png",
  telephone: "+79778001981",
  email: "vip-makler@list.ru",
  address: { "@type": "PostalAddress", addressLocality: "Москва", addressCountry: "RU" },
  sameAs: ["https://t.me/vipmakler"],
};

const websiteLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "Центр Развития Бизнеса",
  url: "https://vip-makler.online",
  inLanguage: "ru-RU",
  potentialAction: {
    "@type": "SearchAction",
    target: { "@type": "EntryPoint", urlTemplate: "https://vip-makler.online/catalog?q={search_term_string}" },
    "query-input": "required name=search_term_string",
  },
};

export const viewport: Viewport = { themeColor: "#1b5e20" };

export const metadata: Metadata = {
  metadataBase: new URL("https://vip-makler.online"),
  manifest: "/manifest.webmanifest",
  verification: { yandex: "36e353fa254cabad" },
  title: "Центр Развития Бизнеса — аренда и продажа складов в Москве и области",
  description:
    "Агентство складской недвижимости «Центр Развития Бизнеса»: склады, производственные помещения, аренда и продажа в Москве и Московской области.",
  openGraph: {
    siteName: "Центр Развития Бизнеса",
    locale: "ru_RU",
    type: "website",
    title: "Центр Развития Бизнеса — аренда и продажа складов в Москве и области",
    description: "Склады и производственные помещения в Москве и области. Подбор за 24 часа.",
    images: [{ url: "/img/objects/239/large.webp", width: 1200, height: 900 }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <head>
        <link rel="preconnect" href="https://vip-makler.online" />
        <link rel="preload" as="image" href="/img/backgrounds/slide-1.webp" media="(min-width: 769px)" fetchPriority="high" />
        <link rel="preload" as="image" href="/img/backgrounds/slide-1-768.webp" media="(max-width: 768px)" fetchPriority="high" />
        <link rel="stylesheet" href="/agents-tokens.css" />
        <link rel="preconnect" href="https://mc.yandex.ru" />
      </head>
      <body className="font-sans bg-background text-text-primary antialiased">
        <a href="#main-content" className="skip-link">Перейти к содержимому</a>
        <Header />
        <div id="main-content" className="pt-[72px]" tabIndex={-1}>{children}</div>
        <Footer />
        <AiChat />
        <Metrika />
        <RumBeacon />
        <SwRegister />
            <AskWidget />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(orgLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteLd) }} />
      <CookieConsent />
      <BackToTop />
      <a
        href="tel:+79778001981"
        className="fixed bottom-4 left-4 z-40 rounded-full bg-[#b93c00] px-4 py-3 text-sm font-bold text-white shadow-lg md:hidden"
        aria-label="Позвонить брокеру"
      >
        📞 Позвонить
      </a>
      </body>
    </html>
  );
}
