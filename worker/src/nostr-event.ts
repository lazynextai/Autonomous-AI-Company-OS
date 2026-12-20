// Keep signing separate from transport. The preview path never loads this module.
import { schnorr } from "@noble/curves/secp256k1.js";
import { bytesToHex, hexToBytes } from "@noble/curves/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";

type Note = { created_at: number; kind: number; tags: string[][]; content: string };

export function signNote(key: string, note: Note) {
  const signingKey = hexToBytes(key);
  try {
    const pubkey = bytesToHex(schnorr.getPublicKey(signingKey));
    const serialized = JSON.stringify([0, pubkey, note.created_at, note.kind, note.tags, note.content]);
    const message = sha256(new TextEncoder().encode(serialized));
    return { ...note, pubkey, id: bytesToHex(message), sig: bytesToHex(schnorr.sign(message, signingKey)) };
  } finally {
    signingKey.fill(0);
  }
}
