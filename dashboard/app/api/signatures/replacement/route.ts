import { NextRequest, NextResponse } from "next/server";
import { issueReplacement } from "@/lib/signatureReplacement";

const headers = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};
const deny = (status: number) => NextResponse.json({ error: "Private link unavailable." }, { status, headers });

async function configuration() {
  if (process.env.DELIVERY_MODE === "fixture") return process.env.SIGN_REPLACEMENT_GRANTS;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const env = (await getCloudflareContext({ async: true })).env as { SIGN_REPLACEMENT_GRANTS?: string };
    return env.SIGN_REPLACEMENT_GRANTS;
  } catch {
    return process.env.SIGN_REPLACEMENT_GRANTS;
  }
}

export async function POST(req: NextRequest) {
  const owner = process.env.DASHBOARD_SESSION_TOKEN;
  if (!owner || req.cookies.get("lazynext_session")?.value !== owner) return deny(401);
  const origin = req.headers.get("origin");
  const local = process.env.DELIVERY_MODE === "fixture" && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin ?? "");
  if (!origin || (!local && origin !== "https://dashboard.lazynext.com") ||
      new URL(origin).host !== req.headers.get("host") ||
      (req.headers.has("sec-fetch-site") && req.headers.get("sec-fetch-site") !== "same-origin") ||
      req.headers.get("x-lazynext-confirm") !== "private-link") return deny(403);
  if (req.nextUrl.search || req.headers.get("content-type")?.split(";")[0] !== "application/json") return deny(400);
  if (Number(req.headers.get("content-length")) > 512) return deny(413);
  const reader = req.body?.getReader();
  if (!reader) return deny(400);
  const bytes = new Uint8Array(512);
  let count = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.length + count > bytes.length) {
        await reader.cancel();
        return deny(413);
      }
      bytes.set(value, count);
      count += value.length;
    }
    const data = JSON.parse(new TextDecoder().decode(bytes.subarray(0, count)));
    if (!data || typeof data.id !== "string" || Object.keys(data).length !== 1) return deny(400);
    const link = await issueReplacement(await configuration(), data.id);
    return link ? NextResponse.json(link, { headers }) : deny(404);
  } catch {
    return deny(400);
  }
}
