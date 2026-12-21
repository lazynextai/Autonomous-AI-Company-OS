/**
 * Server-only helper for a dedicated, client-controlled preview.
 * The test application's own routing logic supplies the outcome. Never link a
 * live CRM, inbox, mailing service or customer data to this environment.
 */
import { code, Invalid, requireThat } from "./model";

export interface TestSink {
  TEST_INBOX: Fetcher;
  TEST_INBOX_WRITE_TOKEN: string;
  PREVIEW_MODE: string;
  PREVIEW_BUILD: string;
}

export function sandboxBuild(env: TestSink) {
  requireThat(
    env.PREVIEW_MODE === "isolated-test" &&
      env.TEST_INBOX &&
      /^[A-Za-z0-9_-]{40,128}$/.test(env.TEST_INBOX_WRITE_TOKEN),
    "No isolated preview configured.",
    503,
  );
  return code(env.PREVIEW_BUILD, "Build");
}

export function checkPreviewRequest(request: Request, env: TestSink) {
  const build = sandboxBuild(env);
  requireThat(
    !new URL(request.url).search &&
      !request.headers.has("cookie") &&
      !request.headers.has("authorization") &&
      request.headers.get("X-Lazynext-Preview") === "sandbox",
    "This preview only accepts controlled checks.",
    403,
  );
  requireThat(request.headers.get("X-Lazynext-Release") === build, "The approved version is different.", 409);
  return build;
}

export async function syntheticSubmission(request: Request, env: TestSink, form: string) {
  const release = checkPreviewRequest(request, env);
  requireThat(
    request.method === "POST" && new URL(request.url).pathname === "/_lazynext/submit/" + code(form, "Form"),
    "Unrecognized submission.",
    405,
  );
  requireThat(
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ===
      "application/x-www-form-urlencoded" && !request.headers.has("content-encoding"),
    "Use a native form submission.",
    415,
  );
  const stream = request.body?.getReader();
  requireThat(stream, "Missing form.");
  const buffer = new Uint8Array(256);
  let n = 0;
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    if (n + value.length > buffer.length) {
      await stream.cancel();
      throw new Invalid("Form too large.", 413);
    }
    buffer.set(value, n);
    n += value.length;
  }
  // Require exactly the one native encoding used by the runner. No names,
  // destinations, query overrides, invisible controls or real addresses.
  const raw = new TextDecoder().decode(buffer.subarray(0, n));
  const match = /^email=([0-9a-f]{32})%40lazynext\.invalid$/.exec(raw);
  requireThat(match, "Invalid synthetic form.");
  return { trace: match[1], release, email: decodeURIComponent(raw.slice("email=".length)) };
}

export async function saveTestRecord(
  env: TestSink,
  record: {
    trace: string;
    // Obtain this from the mapped test subscriber, never from the expected list.
    mappedEmail: string;
    id: string;
    destination: string;
    release: string;
  },
) {
  const build = sandboxBuild(env);
  requireThat(
    record.release === build && /^[a-f0-9]{32}$/.test(record.trace),
    "The test record could not be attributed to this build.",
  );
  const mapped = typeof record.mappedEmail === "string" &&
    /^([a-f0-9]{32})@lazynext\.invalid$/.exec(record.mappedEmail);
  requireThat(mapped, "The mapped subscriber must be an isolated test address.");
  const event = {
    trace: record.trace,
    // Only an opaque test alias can cross this boundary. The test inbox
    // compares it independently and discards the supplied alias.
    savedAlias: mapped[1],
    id: code(record.id, "Logical record"),
    destination: code(record.destination, "Test destination"),
    release: build,
  };
  // The hostname is an inert placeholder understood by the private service
  // binding. There is deliberately no fallback to global fetch or a live sink.
  try {
    const response = await env.TEST_INBOX.fetch("https://inbox.invalid/records", {
      redirect: "manual",
      method: "POST",
      signal: AbortSignal.timeout(2500),
      headers: { "content-type": "application/json", authorization: "Bearer " + env.TEST_INBOX_WRITE_TOKEN },
      body: JSON.stringify(event),
    });
    if (response.status === 200 && response.headers.get("content-type")?.startsWith("application/json")) {
      const result = await response.json<{ saved?: boolean; replay?: boolean }>();
      if (result.saved === true && typeof result.replay === "boolean") return;
    }
  } catch {
    // A write may have reached the sink. Never retry or expose the provider error here.
  }
  throw new Invalid("No confirmed test write. Reconcile the original trace.", 503);
}
