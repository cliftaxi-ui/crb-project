import type { Metadata } from "next";
import { LkAccount } from "@/components/lk-account";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";

export const metadata: Metadata = {
  title: "Регистрация — ЦРБ",
  robots: { index: false, follow: false },
};

export default function RegisterPage() {
  return (
    <main className="container-narrow py-12">
      <Breadcrumbs items={[{ label: "Регистрация" }]} />
      <h1 className="mb-6 text-3xl font-bold">Регистрация</h1>
      <LkAccount initialMode="register" />
    </main>
  );
}
