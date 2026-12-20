// Old clients and bookmarks must get the same answer for every member
// action, before reading a body, looking up an account or sending mail.
// The separate owner sign-in remains at /api/login.
export function POST() {
  return Response.json(
    { error: "New accounts are closed. Member sign-in and account recovery are paused." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
}
