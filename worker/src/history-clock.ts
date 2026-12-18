// Use the existing ten-minute company tick to request the existing protected
// backup. The clock has no access to the archive, the Drive grant or the key.
const historyDispatchURL = "https://api.github.com/repos/lazynextai/Autonomous-AI-Company-OS/actions/workflows/backup.yml/dispatches";
const historyClockFlag = "flag:hourly_history_clock";
const historyClockReceipt = "history:clock:last";

export async function requestHourlyHistory(
  event: { scheduledTime: number; cron: string },
  kv: Pick<KVNamespace, "get" | "put">,
  github: () => Promise<string | null>,
): Promise<void> {
  const at = event.scheduledTime;
  const now = Date.now();
  // 30 minutes past UTC is the start of the hour in India. A late tick
  // cannot replay a previous hour or substitute a different workflow.
  if (event.cron !== "*/10 * * * *" || !Number.isSafeInteger(at) ||
      at > now + 60_000 || now - at >= 600_000 || new Date(at).getUTCMinutes() !== 30) return;
  if (await kv.get(historyClockFlag) !== "on") return;
  const slot = new Date(at).toISOString().slice(0, 13);
  const key = "history:clock:requested:" + slot;
  if (await kv.get(key)) return;
  const note = (state: string, run?: number) =>
    kv.put(historyClockReceipt, JSON.stringify({ slot, state, run }), { expirationTtl: 172800 });
  const token = await github();
  if (!token || !/^[A-Za-z0-9_.-]{16,512}$/.test(token)) return note("unavailable");

  // Do not retry an ambiguous network result by launching a second run.
  await kv.put(key, "1", { expirationTtl: 7200 });
  let response: Response;
  try {
    response = await fetch(historyDispatchURL, {
      // Workers supports manual redirects. Only 200 and 204 pass below.
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(12000),
      headers: {
        "Authorization": "Bearer " + token, "User-Agent": "Lazynext-History",
        "Accept": "application/vnd.github+json", "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2026-03-10",
      },
      body: JSON.stringify({
        ref: "main",
        inputs: { hourly_history: true, export_database: false, verify_access: false, save_history: false },
      }),
    });
  } catch {
    return note("unconfirmed");
  }
  if (response.status !== 200 && response.status !== 204) {
    await response.body?.cancel().catch(() => {});
    return note("http_" + response.status);
  }
  // A dispatch receipt means GitHub accepted the request. Only the backup
  // worker can confirm the file was encrypted, saved and read back.
  const body = response.status === 200
    ? await response.json<{ workflow_run_id?: number }>().catch(() => null) : null;
  const run = body?.workflow_run_id;
  await note("accepted", typeof run === "number" && Number.isSafeInteger(run) && run > 0 ? run : undefined);
}
