// Only these Settings entries can appear in the owner summary. The worker
// returns names, never values, from /kv/list. Do not expose the raw list.
export const connectorIds = [
  "x", "linkedin", "meta", "facebook", "instagram", "threads", "bluesky", "mastodon",
  "reddit", "pinterest", "vk", "youtube", "tiktok", "snapchat", "nostr", "gmb",
  "discord", "slack", "telegram", "matrix", "teams", "mattermost", "zulip", "viber",
  "line", "devto", "hashnode", "medium", "wordpress", "github", "gitlab", "tumblr",
  "ghost", "beehiiv", "lemmy", "listmonk", "webhook", "ayrshare", "postiz", "letmepost",
  "buffer", "twilio", "whatsapp", "brevo", "signwell",
];

// Mirror the appFallback entries in worker/src/connect_oauth.ts.
export const signInApps: Record<string, string | null> = {
  x: null, linkedin: null, tumblr: null, pinterest: null, tiktok: null,
  facebook: "meta_app", instagram: "meta_app", meta: "meta_app",
  whatsapp: "meta_app", threads: "meta_app", youtube: "google_app", gmb: "google_app",
};

export type Setup = { saved: boolean; app?: boolean };

export function connectorSetup(keys: unknown): Record<string, Setup> | null {
  if (!Array.isArray(keys) || keys.some((key) => typeof key !== "string")) return null;
  const names = new Set(keys);
  return Object.fromEntries(connectorIds.map((id) => {
    const state: Setup = { saved: names.has(`conn:${id}`) };
    if (Object.hasOwn(signInApps, id)) {
      const shared = signInApps[id];
      state.app = names.has(`conn:${id}:app`) || !!(shared && names.has(`conn:${shared}`));
    }
    return [id, state];
  }));
}
