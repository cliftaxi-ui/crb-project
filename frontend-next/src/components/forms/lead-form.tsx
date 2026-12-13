"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { reachGoal } from "@/lib/ab";

export function formatPhoneMask(value: string): string {
  const digits = value.replace(/\D/g, "").replace(/^[78]/, "7").slice(0, 11);
  if (!digits) return "";
  const d = digits.startsWith("7") ? digits : `7${digits}`;
  const parts = [
    d.slice(1, 4),
    d.slice(4, 7),
    d.slice(7, 9),
    d.slice(9, 11),
  ];
  let out = "+7";
  if (parts[0]) out += ` (${parts[0]}`;
  if (parts[0]?.length === 3) out += ")";
  if (parts[1]) out += ` ${parts[1]}`;
  if (parts[2]) out += `-${parts[2]}`;
  if (parts[3]) out += `-${parts[3]}`;
  return out;
}

export function isValidPhone(masked: string): boolean {
  return masked.replace(/\D/g, "").length === 11;
}

export interface LeadFormProps {
  title?: string;
  subtitle?: string;
  compact?: boolean;
  propertyId?: string | number;
  defaultComment?: string;
  formId?: string;
  className?: string;
}

export function LeadForm({ title, subtitle, compact, propertyId, defaultComment, formId = "lead-form", className }: LeadFormProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [comment, setComment] = useState(defaultComment ?? "");
  const [errors, setErrors] = useState<{ name?: string; phone?: string }>({});
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [website, setWebsite] = useState("");
  const idemKey = useRef("");
  if (!idemKey.current && typeof crypto !== "undefined") idemKey.current = crypto.randomUUID();

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError("");
    if (website) return;
    const nextErrors: typeof errors = {};
    if (!name.trim()) nextErrors.name = "Укажите имя";
    if (!isValidPhone(phone)) nextErrors.phone = "Введите корректный номер телефона";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSending(true);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idemKey.current },
        body: JSON.stringify({ name: name.trim(), phone, message: comment.trim(), propertyId, website, idempotencyKey: idemKey.current }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitError(data.error || "Не удалось отправить заявку. Позвоните нам: +7 (977) 800-19-81.");
        return;
      }
      reachGoal("lead_submit");
      setSent(true);
    } catch {
      setSubmitError("Нет связи с сервером — введённые данные сохранены. Проверьте интернет или позвоните +7 (977) 800-19-81.");
    } finally {
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div className={cn("rounded-card bg-success-bg p-6 text-center", className)} role="status">
        <p className="text-lg font-semibold text-success mb-1">Заявка отправлена</p>
        <p className="text-sm text-text-secondary">Перезвоним в течение 15 минут в рабочее время.</p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className={cn("space-y-4", className)} id={formId}>
      {title && <h3 className="text-xl font-semibold">{title}</h3>}
      {subtitle && <p className="text-sm text-text-secondary -mt-2">{subtitle}</p>}
      <Input
        label="Имя"
        name="name"
        placeholder="Как к вам обращаться"
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={errors.name}
        autoComplete="name"
      />
      <Input
        label="Телефон"
        name="phone"
        type="tel"
        placeholder="+7 (___) ___-__-__"
        required
        value={phone}
        onChange={(e) => setPhone(formatPhoneMask(e.target.value))}
        error={errors.phone}
        autoComplete="tel"
        inputMode="tel"
      />
      {!compact && (
        <div>
          <label htmlFor="lead-comment" className="label">Комментарий</label>
          <textarea
            id="lead-comment"
            name="comment"
            rows={3}
            className="input !h-auto py-3 resize-none"
            placeholder="Например: нужен склад 2000 м², срочно"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </div>
      )}
      <div className="absolute -left-[9999px] top-auto h-px w-px overflow-hidden" aria-hidden="true">
        <label htmlFor={`${formId}-website`}>Не заполняйте это поле</label>
        <input id={`${formId}-website`} type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </div>
      {submitError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{submitError}</p>}
      <Button type="submit" variant="primary" className="w-full" disabled={sending}>
        {sending ? "Отправляем…" : "Оставить заявку"}
      </Button>
      <p className="text-xs text-text-secondary text-center">
        Нажимая кнопку, вы соглашаетесь с <Link href="/privacy" className="underline hover:text-accent">политикой конфиденциальности</Link>.
      </p>
    </form>
  );
}
