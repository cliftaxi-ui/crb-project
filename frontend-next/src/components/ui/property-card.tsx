import Image from "next/image";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatArea, formatPrice, type Property } from "@/lib/property";
import { categoryLabel, getCategoryId } from "@/lib/categories";
import { PhotoPlaceholder } from "@/components/ui/photo-placeholder";
import { cn } from "@/lib/utils";

const badgeLabels: Record<string, { label: string; variant: "accent" | "success" | "primary" }> = {
  exclusive: { label: "Эксклюзив", variant: "accent" },
  ready: { label: "Готов к заезду", variant: "success" },
  verified: { label: "Проверенный собственник", variant: "primary" },
};

export function PropertyCard({
  property,
  favorite = false,
  onToggleFavorite,
  compared = false,
  onToggleCompare,
}: {
  property: Property;
  favorite?: boolean;
  onToggleFavorite?: (id: Property["id"]) => void;
  compared?: boolean;
  onToggleCompare?: (id: Property["id"]) => void;
}) {
  const rawPhoto = property.photos?.[0] ?? property.photo;
  const photo = rawPhoto && !rawPhoto.includes("/placeholders/") && !rawPhoto.endsWith("/warehouse.webp") ? rawPhoto : undefined;
  const total =
    property.pricePerM2 && property.area
      ? Math.round(property.pricePerM2 * property.area)
      : property.price;
  const addedAt = property.createdAt ?? property.publishedAt;
  const isNew = addedAt ? Date.now() - new Date(addedAt).getTime() < 7 * 864e5 && Date.now() - new Date(addedAt).getTime() >= 0 : false;

  return (
    <article className="property-card">
      <Link href={`/property/${property.slug ?? property.id}`}>
        <div className="property-card__media">
          {photo ? (
            <Image
              src={photo}
              alt={property.title}
              fill
              loading="lazy"
              sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw"
              className="object-cover transition-transform duration-300 ease-out group-hover:scale-105"
            />
          ) : (
            <PhotoPlaceholder compact />
          )}
          {((property.badges?.length ?? 0) > 0 || property.virtualTourUrl || property.videoUrl || isNew) && (
            <div className="property-card__badges">
              {isNew && <Badge variant="success">Новый</Badge>}
              {property.badges?.map((b) => (
                <Badge key={b} variant={badgeLabels[b]?.variant ?? "primary"}>
                  {badgeLabels[b]?.label ?? b}
                </Badge>
              ))}
              {property.videoUrl && <Badge variant="primary">Видео</Badge>}
              {property.virtualTourUrl && <Badge variant="primary">3D-тур</Badge>}
            </div>
          )}
        </div>

        <div className="property-card__content">
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-text-secondary">
            {categoryLabel(getCategoryId(property))}
          </p>
          <h3 className="property-card__title">{property.title}</h3>

          <div className="property-card__specs">
            {property.propertyClass && <span className="spec">Класс {property.propertyClass}</span>}
            {property.ceilingHeight && <span className="spec">Высота {property.ceilingHeight} м</span>}
            {property.docks ? <span className="spec">{property.docks} дока</span> : null}
            {property.area ? <span className="spec">{formatArea(property.area)}</span> : null}
          </div>

          <div className="property-card__price">
            {property.pricePerM2 ? (
              <>
                <span className="price">{property.pricePerM2.toLocaleString("ru-RU")} ₽/м²/мес</span>
                {total ? <span className="price-total">= {formatPrice(total)}/мес</span> : null}
              </>
            ) : (
              <span className="price">{formatPrice(property.price)}</span>
            )}
          </div>

          {property.address && (
            <p className="mt-1 truncate text-xs text-text-muted" title={property.address}>
              {property.address}
            </p>
          )}

          {(property.district || property.distanceFromMkad) && (
            <div className="property-card__location">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 1 1 16 0Z" />
                <circle cx="12" cy="10" r="3" />
              </svg>
              <span>{[property.district, property.distanceFromMkad].filter(Boolean).join(" · ")}</span>
            </div>
          )}
        </div>
      </Link>

      {onToggleFavorite && (
        <button
          type="button"
          className={cn("btn-icon property-card__favorite", favorite && "active")}
          aria-label={favorite ? "Убрать из избранного" : "В избранное"}
          aria-pressed={favorite}
          onClick={(e) => {
            e.preventDefault();
            onToggleFavorite(property.id);
          }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M19 14c1.5-1.5 2-3 2-4.5A4.5 4.5 0 0 0 16.5 5c-1.7 0-3.2.9-4.5 2.5C10.7 5.9 9.2 5 7.5 5A4.5 4.5 0 0 0 3 9.5c0 1.5.5 3 2 4.5l7 7 7-7Z" />
          </svg>
        </button>
      )}
      {onToggleCompare && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onToggleCompare(property.id);
          }}
          className={"absolute bottom-3 left-3 z-10 rounded-full px-3 py-1.5 text-xs font-semibold shadow " + (compared ? "bg-[#1a2332] text-white" : "bg-white/90 text-[#1a2332]")}
          aria-pressed={compared}
          aria-label={compared ? "Убрать из сравнения" : "Добавить к сравнению"}
        >
          {compared ? "✓ В сравнении" : "⇄ Сравнить"}
        </button>
      )}
    </article>
  );
}
