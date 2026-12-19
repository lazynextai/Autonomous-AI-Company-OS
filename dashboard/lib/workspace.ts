// The optional destination is a public routing setting chosen at build time.
// A URL, form field or guest request can never supply the pass destination.
export const practice = "https://workspace.lazynext.com";

export interface WorkspaceEnv {
  WORKSPACE_OWNER?: { open(): Promise<string> };
  AGENCY_OWNER?: { openAgency(host: string): Promise<string> };
}

export function agencyOrigin(host?: string): string | null {
  if (!host || !/^agency-[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?\.lazynext\.com$/.test(host)) return null;
  return "https://" + host;
}

export function workspaceOrigin(action: string | null, host?: string) {
  if (action === "open") return practice;
  if (action === "open-agency") return agencyOrigin(host);
  return null;
}

export async function openFromBinding(env: WorkspaceEnv, action: string | null, host?: string) {
  const origin = workspaceOrigin(action, host);
  if (!origin) return null;
  const pass =
    origin === practice
      ? await env.WORKSPACE_OWNER?.open()
      : await env.AGENCY_OWNER?.openAgency(new URL(origin).hostname);
  return typeof pass === "string" && /^[a-f0-9]{64}$/.test(pass) ? pass : null;
}
