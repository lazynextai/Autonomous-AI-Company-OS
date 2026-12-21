// Local negative control only. Keep the original response independent of
// the deliberately conflicting attempt, even with many previews in flight.
export async function replayWithConflict(destination, wire) {
  const first = await destination.request("writer", "records", wire);
  if (first.status !== 200 || !first.headers.get("content-type")?.startsWith("application/json")) {
    await first.arrayBuffer();
    throw Error("Unconfirmed initial test write");
  }

  // Read the one-shot body before awaiting a second dispatch. A delayed
  // stream from the first dispatch can otherwise be empty on return.
  const acknowledgement = await first.json();
  if (acknowledgement?.saved !== true || typeof acknowledgement.replay !== "boolean")
    throw Error("Unconfirmed initial test write");
  const replay = acknowledgement.replay;
  const repeat = await destination.request("writer", "records", { ...wire, destination: "wrong-list" });
  await repeat.arrayBuffer();
  if (repeat.status !== 409) throw Error("Unexpected retry result");

  // The preview sees what the first write actually confirmed. The paired
  // observer must still block the handover because of the later conflict.
  return Response.json({ saved: true, replay });
}
