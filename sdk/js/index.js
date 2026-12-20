// Lazynext API client — mirrors the Python SDK surface.
// Works in Node 18+ and browsers (global fetch).

const DEFAULT_BASE = "https://ai-company.lazynext.com";

export class Lazynext {
  constructor({ apiKey = "", baseUrl = DEFAULT_BASE } = {}) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  async _get(path, params = {}) {
    const url = new URL(this.baseUrl + path);
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    const r = await fetch(url, { headers: this._headers() });
    if (!r.ok) throw new Error(`lazynext ${r.status}: ${await r.text()}`);
    return r.json();
  }

  async _post(path, body, extraHeaders = {}) {
    const r = await fetch(this.baseUrl + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...this._headers(), ...extraHeaders },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`lazynext ${r.status}: ${await r.text()}`);
    return r.json();
  }

  _headers() {
    return this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {};
  }

  status() { return this._get("/api/v1/status"); }
  health() { return this._get("/api/v1/health"); }
  // Compatibility with separately hosted installations only.
  async joinWaitlist(email) {
    const host = new URL(this.baseUrl).hostname.toLowerCase().replace(/\.+$/, "");
    if (!host || host === "lazynext.com" || host.endsWith(".lazynext.com") ||
        host.endsWith(".dry-hall-6a50.workers.dev")) {
      throw new Error("The Lazynext waiting list is closed.");
    }
    return this._post("/api/v1/waitlist", { email });
  }
  listBriefings(limit = 20) { return this._get("/api/v1/briefings", { limit }).then((d) => d.briefings); }
  getBriefing(id) { return this._get(`/api/v1/briefings/${id}`).then((d) => d.briefing); }
  listTasks(limit = 50) { return this._get("/api/v1/tasks", { limit }).then((d) => d.tasks); }
  createTask(description, { channel = "cto.tasks", priority = 0, acceptanceCriteria = [] } = {}) {
    return this._post("/api/v1/tasks", {
      description,
      channel,
      priority,
      acceptance_criteria: acceptanceCriteria,
    });
  }
  // Result list, matching the Python client. The API envelope is {"results":[...]}.
  searchKnowledge(query, topK = 5, vector) {
    const body = { query, topK };
    if (Array.isArray(vector)) body.vector = vector;
    return this._post("/api/v1/knowledge/search", body).then((d) => {
      if (!Array.isArray(d?.results)) throw new Error("lazynext: knowledge search missing results");
      return d.results;
    });
  }
  listAgents() { return this._get("/api/v1/agents").then((d) => d.agents); }
  mcpTools() {
    return this._mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }).then((d) => d.result?.tools);
  }
  mcpCall(name, args = {}) {
    return this._mcp({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    });
  }
  mcpToolCall(name, args = {}) {
    return this.mcpCall(name, args).then((d) => {
      if (!d?.result || typeof d.result !== "object") throw new Error("lazynext: mcp tool call missing result");
      return d.result;
    });
  }

  _mcp(body) {
    return this._post("/mcp", body, { "MCP-Protocol-Version": "2026-07-28" });
  }
}

export default Lazynext;
