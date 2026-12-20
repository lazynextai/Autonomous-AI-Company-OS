import { NextRequest, NextResponse } from "next/server";
import { verifySession } from "@/lib/auth";

// Root-level public files only (dashboard/public/*). Nested paths like
// /agents/test.js or /tasks/foo.bar are app routes and MUST hit the session gate.
const ROOT_STATIC_EXT =
  /\.(js|css|png|jpg|jpeg|gif|webp|avif|svg|ico|woff2?|ttf|otf|map|json|txt|webmanifest|xml)$/i;

function isPublicStatic(pathname: string): boolean {
  if (pathname.startsWith("/_next/") || pathname.startsWith("/favicon")) return true;
  const rest = pathname.startsWith("/") ? pathname.slice(1) : pathname;
  if (!rest || rest.includes("/")) return false;
  return ROOT_STATIC_EXT.test(rest);
}

// This host is an authenticated admin surface — nothing on it may be indexed.
// robots.txt cannot carry that guarantee: the zone's Cloudflare Managed Content
// preamble opens with an `Allow: /` group for `User-agent: *`, and under
// RFC 9309 §2.2.2 an equal-length Allow/Disallow conflict resolves in favour of
// Allow, which voids any Disallow group appended after it. The response header
// is authoritative for every crawler that honours it, and it must ride the 307
// to /login as well as the 200 login page — hence it is set here, on every
// response this proxy returns, rather than only on rendered pages.
const ROBOTS_VALUE = "noindex, nofollow";

function nonIndexable<T extends NextResponse>(res: T): T {
  res.headers.set("X-Robots-Tag", ROBOTS_VALUE);
  return res;
}

// Session gate: everything except public auth pages, their APIs, and real
// static assets requires the lazynext_session cookie (set by /api/login with the
// owner passphrase stored in the DASHBOARD_PASSPHRASE secret).
// Internal /api/* routes proxy to the worker with the owner bearer token,
// so they require the owner session specifically — a member session
// (lz_user_session, HMAC-signed by /api/auth) only grants page access.
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (
    pathname === "/login" ||
    pathname === "/forgot" ||
    pathname === "/signup" ||
    pathname === "/verify" ||
    pathname === "/reset" ||
    pathname === "/api/login" ||
    pathname === "/api/auth" ||
    isPublicStatic(pathname)
  ) {
    return nonIndexable(NextResponse.next());
  }
  const owner = !!process.env.DASHBOARD_SESSION_TOKEN &&
    req.cookies.get("lazynext_session")?.value === process.env.DASHBOARD_SESSION_TOKEN;
  const member = await verifySession(
    req.cookies.get("lz_user_session")?.value,
    process.env.DASHBOARD_SESSION_TOKEN
  );
  if (pathname.startsWith("/api/")) {
    // /api/logout only clears the caller's own cookies — members allowed.
    if (owner || (pathname === "/api/logout" && member)) return nonIndexable(NextResponse.next());
    return nonIndexable(NextResponse.json({ error: "unauthorized" }, { status: 401 }));
  }
  // Agency summaries are local files. Keep the study view in the owner's area.
  const study = pathname === "/analytics" || pathname.startsWith("/analytics/");
  if (owner || (member && !study)) return nonIndexable(NextResponse.next());
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  if (pathname === "/workspace") url.search = "?next=workspace";
  return nonIndexable(NextResponse.redirect(url));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
