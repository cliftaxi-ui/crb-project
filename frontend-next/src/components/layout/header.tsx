"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCompare, useFavorites } from "@/lib/lk";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { AgentsDashboardLink } from "./agents-dashboard-link";

const PHONE = "+7 (977) 800-19-81";
const PHONE_HREF = "tel:+79778001981";

// Основная навигация: категории объектов, без выпадающих меню.
const categoryLinks = [
  { label: "Склады", href: "/catalog?type=warehouse" },
  { label: "Производство", href: "/catalog?type=production" },
  { label: "Офисы", href: "/catalog?type=office" },
  { label: "ПСН", href: "/catalog?type=psn" },
  { label: "Автосервисы", href: "/catalog?type=autoservice" },
  { label: "Пищевые производства", href: "/catalog?type=food" },
];

const secondaryLinks = [
  { label: "Аналитика", href: "/analytics" },
  { label: "Блог", href: "/blog" },
  { label: "О компании", href: "/about" },
  { label: "Услуги", href: "/services" },
];

export function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  const { favorites } = useFavorites();
  const { compare } = useCompare();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  useEffect(() => {
    document.body.style.overflow = mobileOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileOpen]);

  return (
    <header
      className={cn(
        "fixed top-0 inset-x-0 z-[100] bg-primary text-text-inverse transition-all duration-300",
        scrolled ? "h-[60px] shadow-header" : "h-[72px]"
      )}
    >
      <div className="container-site flex h-full items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-2 shrink-0" aria-label="Центр Развития Бизнеса — на главную">
          <Image
            src="/logo.jpg"
            alt="Центр Развития Бизнеса"
            width={443}
            height={288}
            priority
            className="h-[50px] w-auto rounded-btn bg-white p-0.5"
          />
        </Link>

        {/* Десктоп-навигация: категории без выпадашек */}
        <nav className="hidden lg:flex items-center gap-5 h-full" aria-label="Категории объектов">
          {categoryLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="relative whitespace-nowrap text-[14px] font-medium text-text-inverse transition-colors hover:text-accent after:absolute after:-bottom-1 after:left-0 after:h-0.5 after:w-0 after:bg-accent after:transition-all hover:after:w-full"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          <AgentsDashboardLink />
          <a href={PHONE_HREF} className="phone hidden xl:block text-[15px] font-semibold text-text-inverse hover:text-accent transition-colors">
            {PHONE}
          </a>
          <Link href="/favorites" className="btn-icon relative !text-white/80 hover:!bg-white/10 hover:!text-white" aria-label={`Избранное: ${favorites.length}`}>
            {favorites.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#b93c00] px-1 text-[11px] font-bold text-white">{favorites.length}</span>
            )}
            <svg viewBox="0 0 24 24" fill={favorites.length > 0 ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M19 14c1.5-1.5 2-3 2-4.5A4.5 4.5 0 0 0 16.5 5c-1.7 0-3.2.9-4.5 2.5C10.7 5.9 9.2 5 7.5 5A4.5 4.5 0 0 0 3 9.5c0 1.5.5 3 2 4.5l7 7 7-7Z" />
            </svg>
          </Link>
          <Link href="/compare" className="btn-icon relative hidden sm:flex !text-white/80 hover:!bg-white/10 hover:!text-white" aria-label={`Сравнение: ${compare.length} из 5`}>
            {compare.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#b93c00] px-1 text-[11px] font-bold text-white">{compare.length}</span>
            )}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M8 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3M12 8v8m-4-4h8" />
            </svg>
          </Link>
          <Link href="/lk" className="btn-icon relative !text-white/80 hover:!bg-white/10 hover:!text-white" aria-label="Личный кабинет">
            {favorites.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#b93c00] px-1 text-[11px] font-bold text-white">{favorites.length}</span>
            )}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" />
            </svg>
          </Link>
          <Link href="/#lead-form" className="btn-primary !h-10 !px-4 !text-sm hidden sm:inline-flex whitespace-nowrap">
            Оставить заявку
          </Link>

          {/* Бургер */}
          <button
            type="button"
            className="flex h-10 w-10 flex-col items-center justify-center gap-[5px] lg:hidden"
            aria-label={mobileOpen ? "Закрыть меню" : "Открыть меню"}
            aria-expanded={mobileOpen}
            aria-controls="mobile-menu"
            onClick={() => setMobileOpen((v) => !v)}
          >
            <span className={cn("block h-0.5 w-6 bg-text-inverse transition-all duration-300", mobileOpen && "translate-y-[7px] rotate-45")} />
            <span className={cn("block h-0.5 w-6 bg-text-inverse transition-all duration-300", mobileOpen && "opacity-0")} />
            <span className={cn("block h-0.5 w-6 bg-text-inverse transition-all duration-300", mobileOpen && "-translate-y-[7px] -rotate-45")} />
          </button>
        </div>
      </div>

      {/* Мобильное меню */}
      {mobileOpen && (
        <div id="mobile-menu" className="fixed inset-x-0 top-[60px] bottom-0 z-40 overflow-y-auto bg-primary lg:hidden">
          <nav className="container-site py-6" aria-label="Мобильная навигация">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/75">Типы объектов</p>
            {categoryLinks.map((link) => (
              <Link key={link.href} href={link.href} className="block border-b border-white/10 py-3.5 text-lg font-medium">
                {link.label}
              </Link>
            ))}
            <p className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-white/75">Компания</p>
            {secondaryLinks.map((link) => (
              <Link key={link.href} href={link.href} className="block border-b border-white/10 py-3.5 text-lg font-medium">
                {link.label}
              </Link>
            ))}
            <div className="pt-6 space-y-4">
              <Link href="/lk" className="block text-lg font-medium">Личный кабинет</Link>
              <a href={PHONE_HREF} className="phone block text-xl font-semibold">{PHONE}</a>
              <Link href="/#lead-form" className="btn-primary w-full">Оставить заявку</Link>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
