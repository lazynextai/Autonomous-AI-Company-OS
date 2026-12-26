export const project = "https://github.com/lazynextai/Autonomous-AI-Company-OS";
export const fullVersion = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{40}$/.test(s);
export const siteNames = {
  workspace: "Private workspace",
  dashboard: "Owner dashboard",
  public: "Public website",
};
export const states = {
  verified: "Published and checked",
  rehearsed: "Checked without publishing",
  restored: "Previous software restored",
  stopped: "Stopped before switching",
  checking: "Checking",
  uploading: "Uploading",
  publishing: "Changing versions",
  verifying: "Checking the site",
  restoring: "Restoring",
  "needs-review": "Check the release on your Mac",
};
type Site = keyof typeof siteNames;
const isSite = (site: unknown): site is Site => typeof site === "string" && Object.hasOwn(siteNames, site);
type Status = keyof typeof states;
const isState = (status: unknown): status is Status =>
  typeof status === "string" && Object.hasOwn(states, status);
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const version = (v: unknown) =>
  typeof v === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const stop = (): never => {
  throw Error("Choose an original release record from this Mac.");
};

// Return only the values we render. A receipt is an editable reading copy.
// It cannot approve, initiate or roll back software.
export function releaseRecord(text: string) {
  if (text.length > 128000) return stop();
  const d: unknown = JSON.parse(text);
  if (
    !object(d) ||
    d.format !== "ln-release/1" ||
    !fullVersion(d.revision) ||
    !isState(d.status) ||
    typeof d.approved !== "boolean" ||
    !Array.isArray(d.sites) ||
    !d.sites.length ||
    !d.sites.every(isSite) ||
    !Array.isArray(d.attempted) ||
    !d.attempted.every(isSite) ||
    !object(d.files) ||
    !object(d.versions) ||
    !Array.isArray(d.events) ||
    !d.events.length ||
    d.events.length > 50
  )
    return stop();
  const { sites, status, events, files, attempted, versions } = d;
  if (
    sites.join(",") !==
      Object.keys(siteNames)
        .filter((k) => sites.includes(k as Site))
        .join(",") ||
    attempted.join(",") !== sites.slice(0, attempted.length).join(",") ||
    events[0].step !== "checking" ||
    events.at(-1).step !== status ||
    (status === "rehearsed" && (d.approved || attempted.length))
  )
    return stop();
  const items = events.map((e) => {
    if (
      !object(e) ||
      !isState(e.step) ||
      !(e.site === null || (isSite(e.site) && sites.includes(e.site))) ||
      typeof e.at !== "string" ||
      !Number.isFinite(Date.parse(e.at))
    )
      return stop();
    return {
      time: new Date(e.at).toLocaleString(),
      step: states[e.step],
      site: e.site ? siteNames[e.site] : "",
    };
  });
  if (status === "verified") {
    const steps = [
      "checking",
      ...sites.map((s) => "uploading/" + s),
      ...sites.flatMap((s) => ["publishing/" + s, "verifying/" + s]),
      "verified",
    ];
    if (
      !d.approved ||
      attempted.length !== sites.length ||
      steps.length !== events.length ||
      steps.some((a, i) => a !== events[i].step + (events[i].site ? "/" + events[i].site : "")) ||
      sites.some((s) => {
        const pair = versions[s],
          n = files[s];
        return (
          !object(pair) ||
          !version(pair.before) ||
          !version(pair.next) ||
          pair.before === pair.next ||
          typeof n !== "number" ||
          !Number.isSafeInteger(n) ||
          n < 1
        );
      })
    )
      return stop();
  }
  return {
    revision: d.revision,
    status,
    label: states[status],
    items,
    sites: sites.map((s) => ({ name: siteNames[s], files: status === "verified" ? Number(files[s]) : null })),
    dashboard: status === "verified" && sites.includes("dashboard"),
  };
}
