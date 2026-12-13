import type { Metadata } from "next";
import { LkAccount } from "@/components/lk-account";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";

export const metadata: Metadata = {
  title: "Восстановление пароля — ЦРБ",
  robots: { index: false, follow: false },
};

export default function ResetPasswordPage({ searchParams }: { searchParams: { token?: string } }) {
  return (
    <main className="container-narrow py-12">
      <Breadcrumbs items={[{ label: "Восстановление пароля" }]} />
      <h1 className="mb-6 text-3xl font-bold">Восстановление пароля</h1>
      <LkAccount initialMode={searchParams.token ? "reset" : "forgot"} resetToken={searchParams.token || ""} />
    </main>
  );
}
