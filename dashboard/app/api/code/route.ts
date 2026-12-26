import { NextRequest } from "next/server";
import { destination, matchesSource, publicDetails } from "@/lib/code-reader";

export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const unavailable = (status: number) =>
  Response.json({ error: "Public code unavailable." }, { status, headers });
export async function GET(request: NextRequest) {
  const owner = process.env.DASHBOARD_SESSION_TOKEN;
  if (!owner || request.cookies.get("lazynext_session")?.value !== owner) return unavailable(401);
  const target = destination(request.nextUrl.searchParams, process.env.NEXT_PUBLIC_LAZYNEXT_REVISION);
  if (!target) return unavailable(400);
  if (process.env.DELIVERY_MODE === "fixture") return unavailable(503);
  try {
    const raw = target.view === "readme" || target.view === "file";
    const r = await fetch(target.path, {
      // Workers returns a redirect to us in manual mode. Reject it below without following it.
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      credentials: "omit",
      headers: {
        Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "user-agent": "Lazynext-Code/1",
      },
    });
    if (!r.ok || Number(r.headers.get("content-length") || 0) > 1000000) return unavailable(502);
    const bytes = await r.arrayBuffer();
    if (bytes.byteLength > 1000000) return unavailable(502);
    if ("hash" in target && target.hash && !(await matchesSource(bytes, target.hash)))
      return unavailable(409);
    const body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (raw)
      return new Response(target.view === "readme" ? body.slice(0, 4000) : body, {
        headers: { ...headers, "content-type": "text/plain; charset=utf-8" },
      });
    return Response.json(
      publicDetails(target.view, "name" in target ? target.name : undefined, JSON.parse(body)),
      { headers },
    );
  } catch {
    return unavailable(503);
  }
}
