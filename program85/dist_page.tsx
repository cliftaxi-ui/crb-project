import { permanentRedirect, notFound } from "next/navigation";
const VALID = new Set(["krasnogorsk","khimki","istra","solnechnogorsk","zelenograd","nahabino","dedovsk","tushino","mitino","brekhovo","yurlovo","svetlye-gory"]);
export default function DistrictRedirect({ params }: { params: { slug: string } }) {
  if (!VALID.has(params.slug)) notFound();
  permanentRedirect(`/sklady/arenda/${params.slug}/`);
}
