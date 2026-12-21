/**
 * Temporary sending policy. These are delivery restrictions, not credential
 * changes. Keep local previews available. Review the backlog before removing
 * this rule, since due items are deliberately left in their original state.
 */
const routes = ["discord", "slack", "telegram", "nostr"];
const domains = ["discord.com", "discordapp.com", "slack.com", "slack-gov.com", "telegram.org"];
export const CHAT_PAUSED = "Company chat delivery is paused.";

export function pausedChat(id: string): boolean {
  return routes.includes(id.trim().toLowerCase());
}

/** Check real host boundaries. Never copy a configured address into an error. */
export function pausedChatUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/\.+$/, "");
    return domains.some(domain => host === domain || host.endsWith("." + domain));
  } catch {
    return false; // normal URL validation still applies
  }
}

export function isHookRoute(id: string): boolean {
  return ["webhook", "teams", "mattermost", "matrix"].includes(id);
}

export function pausedChatTarget(id: string, config?: string | null): boolean {
  return pausedChat(id) || (isHookRoute(id) && !!config && pausedChatUrl(config.split("|", 1)[0]));
}

/** A default or ambiguous audience cannot establish that chat is excluded. */
export function pausedBatch(targets: unknown): boolean {
  return !Array.isArray(targets) || targets.length === 0 || targets.some(
    x => typeof x !== "string" || !/^[a-z0-9_-]+$/i.test(x) ||
      x.toLowerCase() === "all" || pausedChat(x),
  );
}

/** Only fixed SQL text. No configuration value is interpolated into SQL. */
export function eligibleForPosting(held: Set<string>): string {
  let allowed = "lower(trim(connector)) NOT IN ('discord', 'slack', 'telegram', 'nostr')";
  if (held.has("webhook")) allowed += " AND lower(trim(connector)) <> 'webhook'";
  if (held.has("teams")) allowed += " AND lower(trim(connector)) <> 'teams'";
  if (held.has("mattermost")) allowed += " AND lower(trim(connector)) <> 'mattermost'";
  if (held.has("matrix")) allowed += " AND lower(trim(connector)) <> 'matrix'";
  // Older scheduled broadcasts discarded the platform list. Leave them alone.
  // CASE keeps unrelated or malformed payloads out of the JSON expressions.
  return allowed + ` AND CASE
    WHEN lower(trim(connector)) <> 'ayrshare' THEN 1
    WHEN NOT json_valid(payload) THEN 0
    WHEN json_type(payload, '$.platforms') = 'array'
      AND json_array_length(payload, '$.platforms') > 0
    THEN NOT EXISTS (
      SELECT 1 FROM json_each(payload, '$.platforms') AS destination
      WHERE destination.type <> 'text' OR destination.value = ''
        OR destination.value GLOB '*[^a-zA-Z0-9_-]*'
        OR lower(destination.value) IN ('all', 'discord', 'slack', 'telegram', 'nostr')
    )
    ELSE 0 END`;
}
