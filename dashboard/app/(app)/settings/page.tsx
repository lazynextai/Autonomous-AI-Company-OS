"use client";

import { useEffect, useState } from "react";
import { PageHeader, Card } from "@/components/ui";
import { queryApi, MUTATE_HEADERS } from "@/lib/api";
import { signInApps, type Setup } from "@/lib/connector-setup";
import { toast } from "@/components/Toast";
import Link from "next/link";
import {
  GitBranch, Mail, Globe, Database, Palette, Cpu, CreditCard,
  Share2, Phone, MessageCircle,
  FileCheck2, BookOpen, Webhook,
} from "lucide-react";

const INTEGRATIONS = [
  { name: "GitHub", desc: "Company code and release checks", icon: GitBranch, setup: "Review installation permissions for the Lazynext organization and each repository." },
  { name: "Brevo", desc: "Account and company email", icon: Mail, setup: "Check the approved sender and the saved access key in the connector library." },
  { name: "Workers AI", desc: "AI models for company tasks", icon: Cpu, setup: "Check model access and current usage limits in Cloudflare." },
  { name: "Cloudflare", desc: "Hosting, company data and background jobs", icon: Globe, setup: "Review the deployed services, access permissions and spending limits in Cloudflare." },
  { name: "Penpot", desc: "Company design files", icon: Palette, setup: "Confirm access to the company workspace before sharing any design files." },
  { name: "Browser checks", desc: "Open and test web pages", icon: Database, setup: "Review browser availability and project usage in Cloudflare." },
  { name: "Web search", desc: "Public research", icon: Globe, setup: "Review the search provider account and remaining requests before starting a research job." },
  { name: "Dodo Payments", desc: "Test mode only. Checkout tests do not collect money.", icon: CreditCard, setup: "Use the test account for payment rehearsals. Keep test purchases out of revenue reports." },
];

// Connector library: services that run outside Cloudflare. CRM, support,
// scheduling, commerce, and email marketing are native on D1 now.
// What's left are destination networks Cloudflare can't reach, Brevo for
// email delivery, plus SignWell for legal-grade e-signatures.
const CONNECTORS: { group: string; icon: typeof Share2; items: { id: string; name: string; credFormat: string }[] }[] = [
  {
    group: "Social posting", icon: Share2,
    items: [
      { id: "x", name: "X / Twitter", credFormat: "OAuth 2 user access or OAuth 1 consumer key, consumer secret, access token and secret separated by vertical bars." },
      { id: "linkedin", name: "LinkedIn", credFormat: "access_token[:urn]. Agents post B2B content." },
      { id: "meta", name: "Meta Ads", credFormat: "access_token:ad_account_id. Run paid campaigns." },
      { id: "facebook", name: "Facebook Page", credFormat: "page_access_token:page_id. Organic page posts." },
      { id: "instagram", name: "Instagram", credFormat: "access_token:ig_user_id. Image plus caption posts." },
      { id: "threads", name: "Threads", credFormat: "access_token:threads_user_id. Meta text posts." },
      { id: "bluesky", name: "Bluesky", credFormat: "handle:app_password (bsky.app → Settings → App passwords)" },
      { id: "mastodon", name: "Mastodon", credFormat: "instance_host:access_token for any fediverse instance" },
      { id: "reddit", name: "Reddit", credFormat: "client_id:secret:user:pass:sub (script app OAuth)" },
      { id: "pinterest", name: "Pinterest", credFormat: "access_token:board_id. Image pins, image_url required." },
      { id: "vk", name: "VK", credFormat: "access_token:owner_id from a vk.com/dev app; negative owner posts to the community wall" },
      { id: "youtube", name: "YouTube", credFormat: "OAuth. Video uploads only (media_url); the API has no text posts." },
      { id: "tiktok", name: "TikTok", credFormat: "OAuth. Video via pull-from-url; the media domain must be verified, and unaudited apps post private." },
      { id: "snapchat", name: "Snapchat", credFormat: "access_token:public_profile_id. Requires approved access and a separately uploaded Story media ID." },
      { id: "nostr", name: "Nostr", credFormat: "Dedicated signing key and optional relay list. Never use a personal key." },
      { id: "gmb", name: "Google Business", credFormat: "OAuth. Local posts on the Maps/Search listing." },
    ],
  },
  {
    group: "Chat / messaging", icon: MessageCircle,
    items: [
      { id: "discord", name: "Discord", credFormat: "channel webhook URL for server announcements" },
      { id: "slack", name: "Slack", credFormat: "incoming-webhook URL for workspace updates" },
      { id: "telegram", name: "Telegram", credFormat: "bot_token:chat_id for channel or group messages" },
      { id: "matrix", name: "Matrix", credFormat: "homeserver|room_id|access_token (Element and others)" },
      { id: "teams", name: "MS Teams", credFormat: "Power Automate webhook URL for a channel's Workflows (O365 connectors retired May 2026)" },
      { id: "mattermost", name: "Mattermost", credFormat: "incoming-webhook URL from Integrations, Incoming Webhooks" },
      { id: "zulip", name: "Zulip", credFormat: "base_url|bot_email|api_key from Settings, Bots" },
      { id: "viber", name: "Viber", credFormat: "auth_token from partners.viber.com; payload.to or broadcast_list" },
      { id: "line", name: "LINE", credFormat: "channel_access_token for the Messaging API; broadcasts to all friends" },
    ],
  },
  {
    group: "Dev publishing", icon: BookOpen,
    items: [
      { id: "devto", name: "Dev.to", credFormat: "api_key from dev.to, Settings, Extensions, API keys" },
      { id: "hashnode", name: "Hashnode", credFormat: "token:publication_id from Account, Developer settings" },
      { id: "medium", name: "Medium", credFormat: "integration_token. The API is officially unsupported; tokens still work (best-effort)." },
      { id: "wordpress", name: "WordPress", credFormat: "site_base|user|app_password (WP 5.6 and later app passwords)" },
      { id: "github", name: "GitHub", credFormat: "pat. Posts public gists; the same PAT powers repo ops." },
      { id: "gitlab", name: "GitLab", credFormat: "pat or host:pat with the 'api' scope; posts public snippets" },
      { id: "tumblr", name: "Tumblr", credFormat: "access_token:blog_name from a Tumblr OAuth app" },
      { id: "ghost", name: "Ghost", credFormat: "site_base|key_id:key_secret from a custom integration admin key" },
      { id: "beehiiv", name: "beehiiv", credFormat: "api_key:publication_id (Max or Enterprise plan)" },
      { id: "lemmy", name: "Lemmy", credFormat: "instance|user|pass for the fediverse; 'to' is the community_id" },
      { id: "listmonk", name: "Listmonk", credFormat: "base|user|pass|list_id for self-hosted newsletter campaigns" },
    ],
  },
  {
    group: "Bridges", icon: Webhook,
    items: [
      { id: "webhook", name: "Webhook", credFormat: "https:// url with optional (|bearer) for Zapier/Make/n8n/IFTTT fan-out" },
      { id: "ayrshare", name: "Ayrshare", credFormat: "api_key. One call posts to TikTok, YouTube, Snapchat, GMB and 10 more." },
      { id: "postiz", name: "Postiz", credFormat: "api_key|integration_id[|base_url] for the open-source client, 27 platforms" },
      { id: "letmepost", name: "LetMePost", credFormat: "API key and account IDs separated by a vertical bar." },
      { id: "buffer", name: "Buffer", credFormat: "api_key:channel_id from Settings, API key; queues to the channel" },
    ],
  },
  {
    group: "Phone / SMS", icon: Phone,
    items: [
      { id: "twilio", name: "Twilio", credFormat: "Account SID, auth token and number for SMS and voice" },
      { id: "whatsapp", name: "WhatsApp Business", credFormat: "API token and phone id for chat notifications" },
    ],
  },
  {
    group: "Email", icon: Mail,
    items: [
      { id: "brevo", name: "Brevo", credFormat: "api_key, or sender@domain.com:api_key from brevo.com, SMTP & API" },
    ],
  },
  {
    group: "Legal signing", icon: FileCheck2,
    items: [
      { id: "signwell", name: "SignWell", credFormat: "api_key for the free legal e-sign API, 25 docs/mo (signwell.com, Settings, API)" },
    ],
  },
];

const FLAGS = [
  { key: "flag:briefing_emails", label: "Briefing emails", desc: "Weekly founder report to your inbox" },
  { key: "flag:auto_deploy", label: "Auto-deploy", desc: "DevOps ships products without approval" },
  { key: "flag:knowledge_ingestion", label: "Knowledge ingestion", desc: "Web research + RAG on new sources" },
  { key: "flag:webhook_alerts", label: "Webhook alerts", desc: "Signed events on deploys + failures" },
  { key: "flag:auto_code_review", label: "Auto code review", desc: "Review agent scores every PR" },
  { key: "flag:maintenance", label: "Maintenance mode", desc: "Show the maintenance screen across the dashboard" },
  { key: "email:weekly_briefing", label: "Email: weekly briefing", desc: "Sunday founder report by email" },
  { key: "email:deploy_alerts", label: "Email: deploy alerts", desc: "Instant email when a product ships" },
  { key: "email:agent_failures", label: "Email: agent failures", desc: "Email when an agent fails 3x" },
  { key: "email:usage_digest", label: "Email: usage digest", desc: "Monthly API + spend digest" },
];

function ChatHook({ platform }: { platform: string }) {
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const name = platform.charAt(0).toUpperCase() + platform.slice(1);
  return (
    <div className="flex gap-2">
      <input
        type="password" autoComplete="off" aria-label={`${name} webhook URL`}
        value={url} disabled={saving} onChange={(e) => setUrl(e.target.value)}
        placeholder={`${name} webhook URL`}
        className="min-w-0 flex-1 bg-input border border-border rounded-lg px-3 py-2 text-xs text-fg outline-none focus:border-accent transition"
      />
      <button
        disabled={!url.trim() || saving}
        aria-label={`Register all company events for ${name}`}
        onClick={async () => {
          if (!url.trim() || !confirm(`Send all future company events to this ${name} address? Check that only authorized people have access.`)) return;
          setSaving(true);
          try {
            const r = await fetch("/api/webhooks", {
              method: "POST", headers: MUTATE_HEADERS,
              body: JSON.stringify({ url: url.trim(), channels: "*" }),
            });
            if (!r.ok || (await r.json())?.ok !== true) throw new Error();
            toast(`${name} address registered. Delivery still needs checking.`);
            setUrl("");
          } catch {
            toast("Could not confirm registration. Check Webhooks before trying again.");
          } finally {
            setSaving(false);
          }
        }}
        className="text-xs bg-accent hover:bg-accentSoft text-white font-semibold px-3.5 py-2 rounded-lg transition disabled:opacity-60"
      >
        Register
      </button>
    </div>
  );
}

function ConnectorHook({ id, name, credFormat, setup }: {
  id: string; name: string; credFormat: string; setup: Setup | null | undefined;
}) {
  const [val, setVal] = useState("");
  const [appVal, setAppVal] = useState("");
  const [savedHere, setSavedHere] = useState(false);
  const [appSavedHere, setAppSavedHere] = useState(false);
  const [saving, setSaving] = useState(false);
  const saved = savedHere || setup?.saved;
  const hasApp = appSavedHere || setup?.app;
  const disabled = saving || !setup;
  async function save(app: boolean) {
    const value = (app ? appVal : val).trim();
    if (!value || disabled) return;
    if (app && !value.split(":")[0].trim()) return toast("Enter the app ID first.");
    if ((app ? hasApp : saved) && !confirm(`Replace the ${name} ${app ? "sign-in app" : "saved credential"} used by the company?`)) return;
    setSaving(true);
    try {
      await kv("put", `conn:${id}${app ? ":app" : ""}`, value);
      if (app) { setAppVal(""); setAppSavedHere(true); }
      else { setVal(""); setSavedHere(true); }
      toast(app ? `${name} app saved. Continue to sign in.` : `${name} saved. Check access under Governance.`);
    } catch {
      toast("Save could not be confirmed. Reload Settings before trying again.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]" data-connector={id}>
      <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
        <div className="text-sm font-semibold text-fg">{name}</div>
        <span className="text-[11px] font-semibold text-muted" role="status">
          {setup === undefined ? "Checking…" : !setup ? "Status unavailable" : saved ? "Credential saved" : "No credential saved"}
        </span>
      </div>
      <div className="text-xs text-muted mb-2">{credFormat}</div>
      <div className="flex gap-2">
        <input
          type="password" autoComplete="off" aria-label={`${name} credential`}
          value={val} disabled={disabled}
          onChange={(e) => setVal(e.target.value)}
          placeholder={saved ? "Paste a replacement" : "API key / token / URL"}
          className="min-w-0 flex-1 bg-input border border-border rounded-lg px-3 py-2 text-xs text-fg outline-none focus:border-accent transition"
        />
        <button
          onClick={() => save(false)} disabled={disabled || !val.trim()}
          aria-label={`Save ${name} credential`}
          className="text-xs bg-accent hover:bg-accentSoft text-white font-semibold px-3.5 py-2 rounded-lg transition shrink-0 disabled:opacity-60"
        >
          {saved ? "Update" : "Save"}
        </button>
      </div>
      {Object.hasOwn(signInApps, id) && (
        <div className="mt-2 text-xs">
          {hasApp && (
            <a href={`/api/connect/${id}`} className="inline-block py-1 text-accentSoft hover:underline">
              Sign in with {name} ↗
            </a>
          )}
          <details className="mt-1 text-muted">
            <summary className="cursor-pointer text-fg">
              {!setup ? "About provider sign-in" : hasApp ? "Sign-in app saved" : "Set up provider sign-in"}
            </summary>
            <p className="my-2">Register this return address with {name} using the company developer account.</p>
            <code className="select-all">https://ai-company.lazynext.com/api/v1/connect/{id}/callback</code>
            <p className="my-2">Save the app ID and secret supplied by the provider. For a public app without a secret, enter the ID only.</p>
            <div className="flex gap-2">
              <input
                type="password" autoComplete="off" aria-label={`${name} sign-in app credentials`}
                value={appVal} disabled={disabled}
                onChange={(e) => setAppVal(e.target.value)}
                placeholder="client_id:client_secret"
                className="min-w-0 flex-1 bg-input border border-border rounded-lg px-3 py-1.5 text-[11px] text-fg outline-none focus:border-accent transition"
              />
              <button
                onClick={() => save(true)} disabled={disabled || !appVal.trim()}
                aria-label={`Save ${name} sign-in app`}
                className="text-[11px] bg-input hover:bg-border text-fg font-semibold px-3 py-1.5 rounded-lg transition shrink-0 disabled:opacity-60"
              >
                Save app
              </button>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}


async function kv(action: "get" | "put", key: string, value?: string) {
  const response = await fetch("/api/kv", {
    method: "POST",
    headers: action === "get" ? { "content-type": "application/json" } : MUTATE_HEADERS,
    body: JSON.stringify({ action, key, value }),
  });
  if (!response.ok) throw new Error("Settings unavailable");
  const data = await response.json();
  if (action === "put" ? data?.ok !== true : !Object.hasOwn(data ?? {}, "value")) {
    throw new Error("Invalid settings response");
  }
  return data;
}

export default function SettingsPage() {
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [setup, setSetup] = useState<Record<string, Setup> | null>();
  const [savingFlag, setSavingFlag] = useState(false);
  const [flagsFailed, setFlagsFailed] = useState(false);
  const [totpSetup, setTotpSetup] = useState(false);
  const [totpUri, setTotpUri] = useState("");
  const [totpSecret, setTotpSecret] = useState("");
  const [totpQr, setTotpQr] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [density, setDensity] = useState<"comfortable" | "compact">("comfortable");

  // Density is a browser preference: read it after hydration, never during
  // render (reading it in the useState initializer made the client's first
  // paint differ from the server HTML (the React #418 hydration mismatch).
  useEffect(() => {
    const stored = localStorage.getItem("lz_density") as "comfortable" | "compact" | null;
    if (stored) setDensity(stored);
  }, []);

  useEffect(() => {
    let ignore = false;
    fetch("/api/kv", { cache: "no-store" })
      .then(async (r) => (r.ok ? (await r.json())?.setup : null))
      .then((data) => { if (!ignore) setSetup(data ?? null); })
      .catch(() => { if (!ignore) setSetup(null); });
    Promise.all(
      [...FLAGS.map((f) => f.key), "flag:two_factor"].map(async (key) =>
        [key, (await kv("get", key)).value === "true"] as const
      )
    )
      .then((pairs) => { if (!ignore) setFlags(Object.fromEntries(pairs)); })
      .catch(() => { if (!ignore) setFlagsFailed(true); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, []);

  const setD = (d: "comfortable" | "compact") => {
    setDensity(d);
    localStorage.setItem("lz_density", d);
    document.documentElement.dataset.density = d;
  };

  const toggle = async (key: string) => {
    if (loading || flagsFailed || savingFlag) return;
    setSavingFlag(true);
    const next = !flags[key];
    try {
      await kv("put", key, String(next));
      setFlags((f) => ({ ...f, [key]: next }));
      const label = FLAGS.find((f) => f.key === key)?.label;
      toast(`${label} ${next ? "enabled" : "disabled"}`);
    } catch {
      setFlagsFailed(true);
      toast("Change unconfirmed. Reload Settings to check the current state.");
    } finally {
      setSavingFlag(false);
    }
  };

  return (
    <>
      <PageHeader title="Settings" subtitle="Company services and account setup." />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 max-w-5xl [overflow-wrap:anywhere]">
        <Card className="p-0 overflow-hidden lg:col-span-2">
          <div className="px-5 py-4 border-b border-border">
            <h2 className="text-sm font-semibold">Services</h2>
            <p className="text-xs text-muted mt-1">
              Choose a service for setup guidance. See <Link href="/governance" className="text-accentSoft underline">Governance</Link> for recent checks.
            </p>
          </div>
          {INTEGRATIONS.map((i) => (
            <details key={i.name} className="px-5 py-3.5 border-b border-border last:border-0">
              <summary className="cursor-pointer flex items-center gap-3">
                <i.icon className="w-4 h-4 shrink-0 text-accentSoft" />
                <span className="flex-1">
                  <span className="block text-sm font-semibold text-fg">{i.name}</span>
                  <span className="block text-xs text-muted">{i.desc}</span>
                </span>
                <span className="text-xs text-accentSoft">Setup</span>
              </summary>
              <p className="text-xs text-muted ml-7 mt-2">{i.setup}</p>
            </details>
          ))}
        </Card>

        <Card>
          <h2 className="text-sm font-semibold mb-3">Company</h2>
          <div className="space-y-3 text-sm">
            <div>
              <div className="text-xs text-muted">Platform</div>
              <div className="text-fg">Lazynext agency reviews and operations</div>
            </div>
            <div>
              <div className="text-xs text-muted">Domains</div>
              <div className="space-y-1 mt-1">
                {[
                  ["lazynext.com", "signup reviews"],
                  ["workspace.lazynext.com", "private workspace"],
                  ["dashboard.lazynext.com", "dashboard"],
                  ["ai-company.lazynext.com", "API"],
                  ["checker.lazynext.com", "accessibility checks"],
                  ["slop.lazynext.com", "writing checks"],
                ].map(([d, r]) => (
                  <div key={d} className="flex items-center justify-between">
                    <a href={`https://${d}`} target="_blank" rel="noreferrer" className="text-accentSoft hover:underline text-xs font-mono">
                      {d}
                    </a>
                    <span className="text-xs text-muted">{r}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted">Runtime</div>
              <div className="text-fg">Local agents → Cloudflare Workers/D1</div>
            </div>
            <div>
              <div className="text-xs text-muted">API</div>
              <a href="https://ai-company.lazynext.com/api/v1/docs" className="text-accentSoft hover:underline">
                ai-company.lazynext.com/api/v1
              </a>
            </div>
          </div>
        </Card>

        <Card className="p-0 overflow-hidden lg:col-span-2">
          <div className="px-5 py-4 border-b border-border text-sm font-semibold">Feature flags</div>
          {flagsFailed && <p role="alert" className="px-5 pt-3 text-xs text-warn">Current settings unavailable. Reload with owner access to check these controls.</p>}
          {FLAGS.map((f) => (
            <div key={f.key} className="flex items-center gap-3.5 px-5 py-3.5 border-b border-border last:border-0">
              <div className="flex-1">
                <div className="text-sm font-semibold text-fg">{f.label}</div>
                <div className="text-xs text-muted">{f.desc}</div>
              </div>
              <button
                onClick={() => toggle(f.key)}
                disabled={loading || flagsFailed || savingFlag}
                aria-pressed={loading || flagsFailed ? undefined : !!flags[f.key]}
                aria-label={`Toggle ${f.label}`}
                className={`w-11 h-6 shrink-0 rounded-full transition relative ${
                  flags[f.key] ? "bg-accent" : "bg-input border border-border"
                }`}
              >
                <span
                  className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
                    flags[f.key] ? "left-[22px]" : "left-0.5"
                  }`}
                />
              </button>
            </div>
          ))}
          <p className="px-5 py-3 text-xs text-muted">
            Stored in Cloudflare KV. Agents read them at runtime via kv_get.
          </p>
        </Card>

        <Card>
          <h2 className="text-sm font-semibold mb-3">Security</h2>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm text-fg">Two-factor auth</div>
                <div className="text-xs text-muted">Owner passphrase login only (Google Authenticator &quot;Lazynext: Admin&quot;). Member email/password accounts do not share this secret.</div>
              </div>
              <button
                disabled={loading || flagsFailed}
                aria-label="Owner two-factor authentication"
                aria-pressed={loading || flagsFailed ? undefined : !!flags["flag:two_factor"]}
                onClick={async () => {
                  if (flags["flag:two_factor"]) {
                    const code = prompt("Enter your authenticator code to disable 2FA:");
                    if (!code) return;
                    const r = await fetch("/api/2fa", {
                      method: "POST",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify({ action: "disable", code }),
                    });
                    if (r.ok) { setFlags((f) => ({ ...f, "flag:two_factor": false })); toast("2FA disabled"); }
                    else toast("Invalid code; 2FA is still on");
                  } else {
                    setTotpSetup(true);
                  }
                }}
                className={`w-11 h-6 shrink-0 rounded-full transition relative ${flags["flag:two_factor"] ? "bg-accent" : "bg-input border border-border"}`}
              >
                <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${flags["flag:two_factor"] ? "left-[22px]" : "left-0.5"}`} />
              </button>
            </div>
            <div className="pt-3 border-t border-border">
              <div className="text-sm text-fg mb-1">Founder email test</div>
              <div className="text-xs text-muted mb-3">This sends a real message. Check the inbox to confirm arrival.</div>
              <button
                onClick={async () => {
                  if (!confirm("Send a real test message to the founder now?")) return;
                  try {
                    const b = await queryApi<{ founder_email?: string }>("SELECT founder_email FROM company_brain LIMIT 1");
                    const email = b[0]?.founder_email;
                    if (!email) return toast("Founder address unavailable.");
                    const r = await fetch("/api/email", {
                      method: "POST",
                      headers: MUTATE_HEADERS,
                      body: JSON.stringify({
                        to: email,
                        subject: "Lazynext founder email delivery test",
                        html: "<p>You requested a message from Lazynext Settings to check this inbox. No action is needed.</p>",
                      }),
                    });
                    toast(r.ok ? "Test requested. Check the founder inbox." : "Test request failed.");
                  } catch {
                    toast("Delivery unconfirmed. Check the inbox before trying again.");
                  }
                }}
                className="text-xs bg-accent hover:bg-accentSoft text-white font-semibold px-3.5 py-2 rounded-lg transition"
              >
                Send real test email
              </button>
            </div>
          </div>
        </Card>

        <Card>
          <h2 className="text-sm font-semibold mb-3">Density</h2>
          <div className="flex gap-2">
            {(["comfortable", "compact"] as const).map((d) => (
              <button
                key={d}
                onClick={() => setD(d)}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium capitalize transition ${
                  density === d ? "bg-accent text-white" : "bg-input text-muted border border-border"
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        </Card>

        <Card>
          <h2 className="text-sm font-semibold mb-3">Chat integrations</h2>
          <p className="text-xs text-muted mb-4">
            Registering an address here sends all future company events to it. Use a private destination.
            To select specific events, go to <Link href="/webhooks" className="text-accentSoft underline">Webhooks</Link>.
          </p>
          <div className="space-y-3">
            {(["slack", "discord", "telegram", "teams", "google chat"] as const).map((platform) => (
              <ChatHook key={platform} platform={platform} />
            ))}
          </div>
        </Card>

        <Card className="p-0 overflow-hidden lg:col-span-2">
          <div className="px-5 py-4 border-b border-border flex items-center gap-2">
            <MessageCircle className="w-4 h-4 text-accentSoft" />
            <div className="text-sm font-semibold">Connector library</div>
          </div>
          <p className="px-5 pt-3 pb-1 text-xs text-muted">
            This library has {CONNECTORS.reduce((count, group) => count + group.items.length, 0)} connectors.
            Saving a credential makes it available to company agents. Check account access in Capability readiness.
            A saved credential alone cannot confirm delivery.
          </p>
          {setup === null && <p role="alert" className="px-5 pt-3 text-xs text-warn">Account settings are unavailable. Reload with owner access to try again.</p>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-0 px-5 py-4">
            {CONNECTORS.map((g) => (
              <div key={g.group} className="mb-5 last:mb-0">
                <div className="flex items-center gap-2 text-xs font-semibold text-muted uppercase tracking-wide mb-3">
                  <g.icon className="w-3.5 h-3.5 text-accentSoft" />
                  {g.group}
                </div>
                <div className="space-y-4">
                  {g.items.map((c) => (
                    <ConnectorHook key={c.id} id={c.id} name={c.name} credFormat={c.credFormat} setup={setup === undefined ? undefined : setup?.[c.id] ?? null} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <h2 className="text-sm font-semibold mb-3">More</h2>
          <div className="space-y-2.5">
            <button
              onClick={async () => {
                if (!confirm("Download a private, unencrypted sample of company data to this device? Use a secure device and store the file privately.")) return;
                const tables = ["company_brain", "agent_memories", "task_log", "milestone_log", "knowledge_chunks"];
                const dump: Record<string, unknown[]> = {};
                try {
                  for (const table of tables) {
                    const response = await fetch("/api/query", {
                      method: "POST",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify({ sql: `SELECT * FROM ${table} LIMIT 500`, params: [] }),
                    });
                    if (!response.ok) throw new Error();
                    const data = await response.json();
                    if (!Array.isArray(data?.results)) throw new Error();
                    dump[table] = data.results;
                  }
                  const a = document.createElement("a");
                  const url = URL.createObjectURL(new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" }));
                  a.href = url;
                  a.download = `lazynext-sample-${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 30_000);
                  toast("Sample download requested. Keep it private.");
                } catch {
                  toast("Could not read all five tables. No file was created.");
                }
              }}
              className="block text-sm text-accentSoft hover:underline"
            >
              Download private sample (up to 500 rows per table) →
            </button>
            <Link href="/webhooks" className="block text-sm text-accentSoft hover:underline">
              Webhooks →
            </Link>
            <a href="https://penpot.lazynext.com" className="block text-sm text-accentSoft hover:underline">
              Design system →
            </a>
            <a href="https://github.com/lazynextai" className="block text-sm text-accentSoft hover:underline">
              GitHub org →
            </a>
          </div>
        </Card>
      </div>

      {totpSetup && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setTotpSetup(false)}>
          <div className="bg-card border border-border rounded-2xl p-6 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-bold text-fg mb-4">Set up two-factor auth</h2>
            {!totpUri ? (
              <button
                onClick={async () => {
                  const r = await fetch("/api/2fa", {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ action: "setup" }),
                  });
                  const d = await r.json();
                  setTotpUri(d.uri);
                  setTotpSecret(d.secret);
                  const QR = await import("qrcode");
                  setTotpQr(await QR.toDataURL(d.uri, { margin: 1, width: 200, color: { dark: "#FAFAFA", light: "#141419" } }));
                }}
                className="w-full bg-accent hover:bg-accentSoft text-white text-sm font-semibold py-2.5 rounded-lg transition"
              >
                Generate secret
              </button>
            ) : (
              <>
                {totpQr && <img src={totpQr} alt="TOTP QR" className="mx-auto rounded-lg mb-4" />}
                <div className="text-xs text-muted mb-1">Or enter manually:</div>
                <code className="block bg-input rounded-lg px-3 py-2 text-xs text-accentSoft font-mono break-all mb-4">{totpSecret}</code>
                <label className="text-xs text-muted">Enter the 6-digit code to confirm</label>
                <input
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  inputMode="numeric"
                  className="w-full bg-input border border-border rounded-lg px-3.5 py-2.5 mt-1.5 text-sm text-fg font-mono tracking-[0.3em] text-center outline-none focus:border-accent transition"
                  placeholder="000000"
                />
                <button
                  onClick={async () => {
                    const r = await fetch("/api/2fa", {
                      method: "POST",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify({ action: "confirm", code: totpCode }),
                    });
                    if (r.ok) {
                      setFlags((f) => ({ ...f, "flag:two_factor": true }));
                      setTotpSetup(false); setTotpUri(""); setTotpCode("");
                      toast("2FA enabled. Code required at sign-in.");
                    } else toast("Invalid code");
                  }}
                  disabled={totpCode.length !== 6}
                  className="w-full mt-3 bg-accent hover:bg-accentSoft disabled:opacity-50 text-white text-sm font-semibold py-2.5 rounded-lg transition"
                >
                  Confirm &amp; enable
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
