// Offline interoperability only. No configured keys, relay, contacts or messages.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { schnorr } from "@noble/curves/secp256k1.js";
import { signNote } from "../src/nostr-event.ts";

test("the upgraded signer produces a valid event for an ephemeral local identity", () => {
  const { secretKey, publicKey } = schnorr.keygen();
  const note = { created_at: 1, kind: 1, tags: [], content: "local fixture · ✓" };
  const result = signNote(Buffer.from(secretKey).toString("hex"), note);
  const address = Buffer.from(publicKey).toString("hex");
  const body = JSON.stringify([0, address, 1, 1, [], note.content]);
  const id = createHash("sha256").update(body).digest();
  assert.equal(result.pubkey, address);
  assert.equal(result.id, id.toString("hex"));
  assert.equal(schnorr.verify(Buffer.from(result.sig, "hex"), id, publicKey), true);
  assert.deepEqual(Object.keys(result).sort(), ["content", "created_at", "id", "kind", "pubkey", "sig", "tags"]);
});
