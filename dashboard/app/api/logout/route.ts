import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export function POST() {
  // Clear both local cookies without using a retired member credential.
  const res = NextResponse.json({ ok: true });
  res.cookies.set("lazynext_session", "", { httpOnly: true, maxAge: 0, path: "/" });
  res.cookies.set("lz_user_session", "", { httpOnly: true, maxAge: 0, path: "/" });
  return res;
}
