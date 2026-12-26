import { NextRequest } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";

export const dynamic = "force-dynamic";

type Client = {
  studio(
    data: unknown,
  ): Promise<{
    refused?: number;
    error?: string;
    answer?: string;
    enabled?: boolean;
    day?: string;
    maximum?: number;
    used?: number;
  }>;
};
const send = (body: object, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

async function handle(r: NextRequest, write: boolean) {
  const token = process.env.DASHBOARD_SESSION_TOKEN;
  if (!token || r.cookies.get("lazynext_session")?.value !== token)
    return send({ error: "Owner access required." }, 401);
  if (
    r.nextUrl.search ||
    r.headers.get("host") !== "dashboard.lazynext.com" ||
    (write &&
      (r.headers.get("origin") !== "https://dashboard.lazynext.com" ||
        (r.headers.has("sec-fetch-site") && r.headers.get("sec-fetch-site") !== "same-origin") ||
        r.headers.get("x-lz-confirm") !== "mutate" ||
        r.headers.get("content-type") !== "application/json" ||
        Number(r.headers.get("content-length") || 0) > 20000))
  )
    return send({ error: "Use the Studio page." }, 403);
  try {
    let body = null;
    if (write) {
      const raw = await r.text();
      if (raw.length > 20000) return send({ error: "Choose a shorter draft." }, 400);
      body = JSON.parse(raw);
      if (
        !body ||
        body.confirm !== true ||
        typeof body.text !== "string" ||
        body.text.length > 3600 ||
        body.text.trim().length < 12 ||
        typeof body.mode !== "string" ||
        Object.keys(body).length !== 3
      )
        return send({ error: "Check the text first." }, 400);
    }
    if (process.env.DELIVERY_MODE === "fixture") throw Error();
    const { env } = await getCloudflareContext({ async: true });
    const client = (env as { WORKSPACE_OWNER: Client }).WORKSPACE_OWNER;
    const { answer, enabled, day, used, maximum, refused, error } = await client.studio(body);
    if (refused === 429) return send({ error: "The shared daily allowance is used up. Try tomorrow." }, 429);
    if (refused === 400)
      return send({ error: "Review the text and remove any private details, links or credentials." }, 400);
    if (
      refused ||
      error ||
      typeof used !== "number" ||
      typeof maximum !== "number" ||
      (write && typeof answer !== "string")
    )
      throw Error();
    return send({ answer, enabled, day, used, maximum });
  } catch {
    return send(
      { error: "No answer confirmed. An attempt may have counted. You can continue locally." },
      503,
    );
  }
}
export async function GET(r: NextRequest) {
  return handle(r, false);
}
export async function POST(r: NextRequest) {
  return handle(r, true);
}
