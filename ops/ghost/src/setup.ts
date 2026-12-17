// This public singleton must never be claimed through the first-run wizard,
// including after a container replacement. Ghost authenticates the owner's PUT
// separately. The GET is a read-only installation status used by the admin UI.
export function guardSetup(request: Request): Response | undefined {
  if (request.method !== "POST" && request.method !== "OPTIONS") return;
  let path: string;
  try {
    path = decodeURIComponent(new URL(request.url).pathname).replace(/[/\\]+/g, "/");
  } catch {
    return new Response("Invalid request path", { status: 400 });
  }
  // Include both versioned and unversioned Ghost Admin API routes.
  if (!/\/authentication\/setup\/?$/i.test(path)) return;
  const headers = {
    Allow: "GET, HEAD, PUT, OPTIONS",
    "Cache-Control": "no-store",
    "X-Lazynext-Setup-Policy": "private",
  };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  return Response.json({ error: "Public setup is disabled." }, { status: 403, headers });
}
