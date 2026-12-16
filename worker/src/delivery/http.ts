import { Invalid, object, requireThat } from "./model";
import type { Payload } from "./model";

const encoder = new TextEncoder();
export function authenticate<Role extends string>(req: Request, tokens: Record<Role, string | undefined>) {
  const supplied = req.headers.get("authorization");
  requireThat(supplied && supplied.length <= 135, "A delivery credential is required.", 401);
  const bytes = encoder.encode(supplied);
  let actor: Role | undefined;
  for (const key of Object.keys(tokens) as Role[]) {
    const expected = encoder.encode("Bearer " + tokens[key]);
    if (bytes.length === expected.length && crypto.subtle.timingSafeEqual(bytes, expected)) actor = key;
  }
  requireThat(actor, "Invalid delivery credential.", 401);
  return actor;
}
export async function body(req: Request): Promise<Payload> {
  requireThat(req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json",
    "Use application/json.", 415);
  const reader = req.body?.getReader();
  requireThat(reader, "Missing command.");
  const buffer = new Uint8Array(16384);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.length + length > buffer.length) {
      await reader.cancel();
      throw new Invalid("Command too large.", 413);
    }
    buffer.set(value, length);
    length += value.length;
  }
  try {
    return object(JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(buffer.subarray(0, length))));
  } catch {
    throw new Invalid("Expected a JSON object.");
  }
}
