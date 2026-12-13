import type { Metadata } from "next";
import { LkAccount } from "@/components/lk-account";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";

export const metadata: Metadata = {
  title: "Вход в личный кабинет — ЦРБ",
  robots: { index: false, follow: false },
};

export default function LoginPage() {
  return (
    <main className="container-narrow py-12">
      <Breadcrumbs items={[{ label: "Вход" }]} />
      <h1 className="mb-6 text-3xl font-bold">Вход в личный кабинет</h1>
      <LkAccount initialMode="login" />
    </main>
  );
}
