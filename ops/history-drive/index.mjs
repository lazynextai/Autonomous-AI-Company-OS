import { authorize } from "./src/identity.mjs";
import { collect } from "./src/history.mjs";
import { Destination } from "./src/drive.mjs";
import { seal } from "./src/archive.mjs";
import { check } from "./src/safety.mjs";
import { offlineRequest } from "./src/offline.mjs";

export async function deliver(env, batch, now, transport = fetch) {
  const config = JSON.parse(env.HISTORY_CONNECTION);
  const destination = await new Destination(config.folder, transport).connect(config);
  const existing = await destination.previous(batch);
  if (existing) {
    check(existing.complete, "incomplete_backup");
    return existing;
  }
  const bundle = await collect(env, now);
  const cipher = await seal(env, bundle);
  const receipt = await destination.save(cipher, batch, new Date(now).toISOString().slice(0, 10));
  check(cipher.complete && receipt.complete, "incomplete_backup");
  return receipt;
}

const reply = (status, message) =>
  new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

// Deliberately no scheduled(), queue, replay, mail or publishing handlers.
// The sealed backup job can only request a save. The separate read path
// requires the enrolled Mac's signature and only returns sealed history.
export default {
  async fetch(request, env) {
    const { pathname, search } = new URL(request.url);
    if (pathname === "/v1/offline") return offlineRequest(request, env);
    if (
      request.method !== "POST" ||
      pathname !== "/v1/save" ||
      search ||
      (request.body !== null &&
        (request.headers.get("content-length") !== "0" || request.headers.has("transfer-encoding")))
    ) {
      return reply(404, "Not found");
    }
    let batch;
    try {
      batch = await authorize(request);
    } catch {
      return reply(403, "Forbidden");
    }
    try {
      // Pin the same public recipient fingerprint as the existing D1 job.
      // Changing the storage credentials cannot silently rotate the key.
      check(
        env.RECIPIENT_SHA256 === "cf57f90f02b81fe29c9b67a66dfe1a3c30822128e4dbd3336256e77f93f4b832",
        "recovery_pin",
      );
      await deliver(env, batch, Date.now());
      return reply(200, "Encrypted history verified");
    } catch {
      return reply(503, "History verification incomplete");
    }
  },
};
