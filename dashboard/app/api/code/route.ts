import { NextRequest } from "next/server";
import { destination, matchesSource, publicDetails } from "@/lib/code-reader";
import { readProject, savedView } from "@/lib/release-project";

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
  const q = request.nextUrl.searchParams;
  const revision = process.env.NEXT_PUBLIC_LAZYNEXT_REVISION;
  const recorded = () => readProject(process.env.LAZYNEXT_PUBLIC_PROJECT, revision);
  if (q.size === 1 && q.get("view") === "release") {
    const copy = recorded();
    return copy ? Response.json(copy, { headers }) : unavailable(503);
  }
  const target = destination(q, revision);
  if (!target) return unavailable(400);
  if (process.env.DELIVERY_MODE === "fixture") return unavailable(503);
  const fallback = (status: number) => {
    if (target.view === "file") return unavailable(status);
    const copy = recorded();
    const result = savedView(copy, target.view, "name" in target ? target.name : undefined);
    if (!copy || result === undefined) return unavailable(status);
    const labelled = { ...headers, "X-Lazynext-Release-Copy": copy.saved };
    return typeof result === "string"
      ? new Response(result, { headers: { ...labelled, "content-type": "text/plain; charset=utf-8" } })
      : Response.json(result, { headers: labelled });
  };
  let received = false;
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
    received = true;
    if (r.status === 403 || r.status === 429 || r.status >= 500) return fallback(502);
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
    // An invalid, mismatched or redirected file must never be replaced with another result.
    return received ? unavailable(503) : fallback(503);
  }
}
