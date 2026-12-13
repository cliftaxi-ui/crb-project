import { NextRequest, NextResponse } from "next/server";

const slugCache = new Map<string, { slug: string | null; at: number }>();
const TTL = 5 * 60 * 1000;

export async function middleware(req: NextRequest) {
  const proto = req.headers.get("x-forwarded-proto") ?? "";
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(",")[0].trim();

  if (proto && proto.split(",")[0].trim() !== "https") {
    const url = req.nextUrl.clone();
    url.protocol = "https:";
    url.host = host || req.nextUrl.host;
    return NextResponse.redirect(url, 308);
  }

  const m = req.nextUrl.pathname.match(/^\/property\/((?:\d+|old-\d+))\/?$/);
  if (m) {
    const id = m[1];
    const hit = slugCache.get(id);
    let slug: string | null | undefined = hit && Date.now() - hit.at < TTL ? hit.slug : undefined;
    if (slug === undefined) {
      try {
        const r = await fetch(`http://127.0.0.1:3001/api/properties/${encodeURIComponent(id)}`, {
          signal: AbortSignal.timeout(4000),
        });
        const data = r.ok ? await r.json() : null;
        slug = data?.slug ?? null;
      } catch {
        slug = null;
      }
      if (slugCache.size > 2000) slugCache.clear();
      slugCache.set(id, { slug: slug ?? null, at: Date.now() });
    }
    if (slug) {
      const url = req.nextUrl.clone();
      url.pathname = `/property/${slug}`;
      return NextResponse.redirect(url, 308);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)"],
  runtime: "nodejs",
};
