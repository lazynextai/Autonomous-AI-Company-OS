# Lazynext AI Slop Checker: usage reference

Complete command-line, API, MCP, and error-code reference for v1.5.0. The
engine is deterministic and zero-dependency: same input always gives the
same score.

---

## CLI (`node api/cli.js`)

### Flag matrix

| Flag | Argument | Default | Purpose |
|---|---|---|---|
| `--help`, `-h` | none | none | Print the usage text and exit 0 |
| `<text>…` | positionals | none | Scan the joined text arguments (plain text) |
| `--file <path>` | path | none | Scan a text file |
| `--url <url>` | http(s) URL | none | Fetch + scan an HTML page (10s timeout, branded UA) |
| `--dir <path>` | directory | none | Project scan (prose/markup/styles/code lenses) |
| `--top <n>` | int | `10` | Project scan: report the top N worst files |
| `--profile <p>` | `default`\|`strict`\|`lenient` | `default` | Severity profile for this scan |
| `--snapshot <file.json>` | path | none | Rendered-tier checks over a computed snapshot (pure, no browser) |
| `--render <url>` | http(s) URL | none | Collect a snapshot (needs optional playwright) then run rendered checks |
| `--judge` | none | none | Run the judgement checklist (5-question review, craft-floor gate, refusal scaffolds, machine PASS/REVIEW/REFUSE verdict). Combines with `--file`, `--url`, `--dir`, or a positional text |
| `--mode <stance>` | `audit`\|`critique`\|`craft-floor`\|`polish`\|`harden`\|`distill` | none | With `--judge`: the review stance. Re-orders the checklist and re-weights objections; never changes the detection. Unknown values fall back to `default` and the report says so |
| `--json` | none | none | Print the machine-readable report (JSON) instead of the table |
| `--rewrite <text>` | none | none | Also apply conservative safe rewrites to the text |
| `--rules` | none | none | Dump the corpus shorthand (id/category/severity) and exit 0 |
| `--rules <spec>` | path \| glob \| csv list | none | Deep-merge external rules (`.js`/`.json`) for this scan |

### CLI exit codes

| Code | Meaning |
|---|---|
| `0` | Scan ran; report is `clean` (score ≤ threshold), or the `--help`/`--json`/`--rules` dump ran. For `--judge`: verdict is **PASS** |
| `1` | Usage/IO error (bad flag value, unreadable file/dir, broken rules file, parse error) |
| `2` | Scan ran; report is **NOT clean** (findings above the threshold). For `--judge`: verdict is **REVIEW** |
| `3` | With `--judge`: verdict is **REFUSE** (a machine-checked craft-floor item failed) |

### Examples

```sh
    node api/cli.js "We must leverage this."
node api/cli.js --file demo/slop.txt --json
node api/cli.js --profile strict "delve deep into this"
node api/cli.js --rules data/rules.ru.js "В современном мире..."
node api/cli.js --rules data/rules.hi.js "आज के डिजिटल युग में..."   # Hindi i18n corpus
node api/cli.js --rules data/rules.es.js "En el mundo actual..."   # Spanish i18n corpus
node api/cli.js --rules data/rules.fr.js "Dans le monde d'aujourd'hui..."   # French i18n corpus
node api/cli.js --rules data/rules.de.js "In der heutigen schnelllebigen Welt..."   # German i18n corpus
node api/cli.js --rules "rules/**/*.js" --dir src
node api/cli.js --dir path/to/project --top 20 --json
node api/cli.js --snapshot snapshot.json
node api/cli.js --render https://example.com --profile lenient
node api/cli.js --judge --file demo/slop.txt     # judgement checklist
node api/cli.js --judge --url https://example.com
node api/cli.js --judge --dir src
node api/cli.js --judge "We must leverage this." # plain-text judge
node api/cli.js --judge --mode critique --file demo/slop.txt   # review stance
```

The `--judge` report is deterministic and machine-built: the 5-question
review (purpose / audience / decision / variety / defaults) ships *hints*
+ *verdictHint* per question plus machine-flagged signals where scan
evidence bears on them; the craft-floor gate (contrast / alignment /
text-hierarchy / spacing / no-fake-data / no-decorative-effects) maps
whichever items have real machine evidence and emits the
non-machineable ones (contrast, alignment) as human checkboxes with
guidance, never a fake machine verdict. Refusal scaffolds follow, then a
summary verdict computed from the machine-verifiable parts alone
(PASS = no objections and floor met, REVIEW = copy/design objections,
REFUSE = a machine-checked floor item failed). The checklist itself is
labelled as human steps.

---

## HTTP API

Run with `node api/server.js` (default `PORT=8787`; set `PORT=3000` to
change). When `web/` exists next to the server, `GET /` serves the branded
web checker; otherwise it returns the JSON service descriptor.

### Routes

| Route | Method | Request body | Response |
|---|---|---|---|
| `/` | GET | none | Service descriptor (JSON) or the web checker page (HTML) |
| `/index.html` | GET | none | Web checker page (alias of `/`) |
| `/health` | GET | none | `{"ok":true,"engine":"lazynext-ai-slop-checker","version":"1.5.0"}` |
| `/rules` | GET | none | Corpus manifest: `{engine, version, count, categories[], rules[]}` |
| `/scan` | POST | `{text}` · `{html}` | Scan report `{engine, version, input, score, verdict, clean, totalPoints, matches[], categories[]}` |
| `/scan` | POST | `{url}` | Fetch (10s timeout) + scan; `source` includes fetched `url`/`html`/`text` |
| `/scan` | POST | `{…, rules_url}` | Deep-merge an http(s) JSON rules file before scanning (JSON only) |
| `/scan` | POST | `{text, rewrite:true}` | Adds `rewrite: {text, changed, changes[]}` to the report |
| `/scan` | POST | `{…, profile}` | `"default"`\|`"strict"`\|`"lenient"` severity profile |
| `/judge` | POST | `{text}` · `{html}` · `{files}` · `{project}` | Judge checklist: 5-question review (with machine signals), craft-floor gate, refusal scaffolds, machine `PASS`\|`REVIEW`\|`REFUSE` verdict (`project` = local directory path; not on Workers) |
| `/scan-project` | POST | `{files, topFiles?, profile?}` | Pooled project report `{engine, version, root, files[], summary, topFiles[], categories[]}` |
| `/render-scan` | POST | `{snapshot}` · `{url}` | Rendered-tier r-* checks over a computed snapshot (pure) or a collected URL (needs playwright) |
| `/mcp` | POST | JSON-RPC 2.0 | MCP: `initialize`, `ping`, `tools/list`, `tools/call` (tools below); GET is 405 (no SSE) |
| `/a2a` | POST | JSON-RPC 2.0 | A2A: `message/send`, `tasks/send`, `tasks/get`; task id == request id |
| `/a2a/tasks/{id}` | GET | none | Replay a completed A2A task result (in-memory, 30-min TTL) |
| `/.well-known/agent.json` | GET | none | Agent discovery card |
| `/widget.js` | GET | none | Embeddable shadow-DOM widget (in-browser engine) |
| `/openapi.json` | GET | none | OpenAPI 3.1 contract for every route |
| `/llms.txt` | GET | none | LLM discovery file |

### Scan report shape

```js
{
  engine: "lazynext-ai-slop-checker",
  version: "1.5.0",
  input: { type: "text", length: 412 },   // text | html | url | render-snapshot
  score: 63,               // 0 (clean) - 100 (max slop)
  verdict: "moderate",     // clean | light | moderate | heavy
  clean: false,            // score <= 9 (or profile threshold)
  totalPoints: 28,
  matches: [{ id, category, severity, kind, index, snippet, context, fix, rewrite? }],
  categories: [{ id, name, count, points }]
}
```

### Judge report shape (POST /judge)

```js
{
  engine: "lazynext-ai-slop-checker-judge",
  version: "1.5.0",
  input: { type: "text", length: 412 },   // text | html | project(dir, filesScanned)
  mode: {                                  // the review stance this report was built under
    id: "default"|"audit"|"critique"|"craft-floor"|"polish"|"harden"|"distill",
    name, desc,
    leads: "fiveQuestionReview"|"craftFloor",   // which section leads
    requested: "…", fallback: boolean           // true when an unknown stance was requested
  },
  scan: { project, score, verdict, clean, matches, ... },   // pooled for project
  fiveQuestionReview: [
    { id, question, hints: [...], verdictHint, signals: [{ id, count }] }
  ],
  craftFloor: [
    { id, name, desc, machine: "ok"|"flag"|"unchecked", evidence: [...], humanCheckbox, guidance }
  ],
  craftFloorMet: boolean,
  refusalScaffolds: [{ name, when, text }],
  summary: { verdict: "PASS"|"REVIEW"|"REFUSE", reasons: [...], machineChecked, humanStepsRequired, note }
}
```

Verdict rules (the machine-checked boundary):
- **REFUSE**: any *machine-checked* craft-floor item carries `machine:"flag"` (e.g. `d-stat-row` → no-fake-data). A stance can never suppress this: the floor is a measurement.
- **REVIEW**: floor passes and the mode-weighted objection points reach that stance's threshold (`machineChecked.weightedObjections >= threshold`). The default stance weights every objection 1 and any objection reaches REVIEW, exactly as before 1.5.0.
- **PASS**: no floor violation and the objections weigh less than the stance's threshold (or there are none). Below-threshold tells are still listed, and the reason names the arithmetic. The 5-question review and any `humanCheckbox` floor items remain human steps: a human objection flips a machine PASS to REVIEW, and `contrast` and `alignment` NEVER carry a machine verdict.

### Judge modes (review stances)

`judgeReport(input, { mode })` also backs `POST /judge {mode}` and MCP `judge {mode}`.
A stance is a **lens**: it re-orders the checklist and re-weights objections.
It never changes the detection: `scan` (score, verdict, matches) and the
floor's machine flags are byte-identical in every stance.

| Stance | Leads with | Severity weights (1/2/3) | REVIEW threshold |
|---|---|---|---|
| `default` (unweighted) | 5-question review | 1 / 1 / 1 | 1 |
| `audit` | craft floor | 1 / 1 / 1 | 1 |
| `critique` | 5-question review | 0.5 / 1.5 / 2 | 2 |
| `craft-floor` | craft floor | 1 / 1 / 1 | 3 |
| `polish` | 5-question review | 0.25 / 0.5 / 1 | 1 |
| `harden` | craft floor | 2 / 2 / 2 | 1 |
| `distill` | 5-question review | 0 / 1 / 2 | 2 |

An unknown mode **falls back to `default`** (it never throws) and the report
records `mode.fallback: true` so the substitution is visible.

```sh
curl -s -X POST localhost:8787/judge -H 'content-type: application/json' \
  -d '{"text":"We must leverage this robust solution.","mode":"critique"}'
node api/cli.js --judge --mode harden --file demo/slop.txt
```

### Project report shape (POST /scan-project)

Send `{"files":[{"name":"intro.md","text":"We received one test record."}]}`
to the REST endpoint or the `scan_project` MCP tool. Names label the files.
The hosted scanner processes the supplied contents in memory and refuses
directory paths, remote file URLs, duplicate labels and generated folders.
The limits are 25 files, 32 KiB per file and 128 KiB total in UTF-8.
Results can include matching excerpts. Exclude secrets from submissions.

Use the same `files` array with `/judge` or MCP `judge` to review the pooled
findings. The local Node server also accepts `dir` for `/scan-project` and
`project` for `/judge`.

```js
{
  engine: "lazynext-ai-slop-checker",
  version: "1.5.0",
  root: "/abs/path",
  files: [{ file, kind, score, points, matches, verdict, report? }],
  summary: { filesScanned, filesWithHits, filesSkipped, totalMatches, totalPoints, score, verdict, verdictBands },
  topFiles: [{ file, kind, score, points, matches, verdict }],
  categories: [{ id, count, points }]
}
```

### Render report shape (POST /render-scan)

Same families as the base report, plus `checks` (the r-* manifest),
`input: { type: "render-snapshot", elements, viewport }`, and
`macrostructure`.

```js
macrostructure: {
  shape: "bento-grid" | "stat-led" | "manifesto" | "long-document" | "letter" |
         "catalogue" | "index-first" | "split-studio" | "feature-stack" |
         "quote-led" | "workbench" | "conversational-faq" | "marquee-hero" |
         "narrative-workflow" | "unknown",
  confidence: 0.85,     // 0 when the snapshot carries too little structure
  signals: ["9 cards in a 3-column × 3-row grid", "uniform tiles 380×240px", ...]
}
```

`macrostructure` is **descriptive evidence, never a violation**. It is read
from structure alone (section count, card-grid regularity, heading density,
media ratio, text per section) and contributes no points, no match and no
verdict movement: the score with and without a recognised shape is identical.
The shape is slop when nobody decided it, and that judgement stays human.
`shape: "unknown"` with `confidence: 0` means the page was too sparse to read,
and the classifier refuses to guess.

---

## MCP (`POST /mcp`, JSON-RPC 2.0)

Methods: `initialize` (protocol `2025-03-26`), `ping`, `tools/list`,
`tools/call`. Batches supported; GET is 405.

| Tool | Input | Returns |
|---|---|---|
| `list_rules` | none | Full corpus (categories + every rule with id/severity/kind/match/fix) |
| `scan_text` | `{text, rewrite?, profile?}` | Text scan report |
| `scan_html` | `{html, profile?}` | HTML scan report (text + design tells) |
| `scan_project` | `{files, topFiles?, profile?}` | Pooled project report. Only the local server also accepts `dir`. |
| `scan_render` | `{snapshot}` · `{url, profile?}` | Rendered-tier report (pure over a snapshot; URL needs the optional collector) |
| `rewrite_text` | `{text}` | Conservative safe rewrites `{text, changed, changes[]}` |
| `judge` | `{text}` · `{html}` · `{files}` · `{dir}` · `{mode?}` | Judge checklist (5-question review + machine signals, craft-floor gate, refusal scaffolds, `PASS`\|`REVIEW`\|`REFUSE` verdict; `dir` needs local filesystem access; `mode` = a review stance) |

```sh
curl -s -X POST localhost:8787/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}'
```

---

## A2A (`POST /a2a`, JSON-RPC 2.0)

Methods: `message/send`, `tasks/send`, `tasks/get`. The task id IS the
JSON-RPC request id; results replay via `tasks/get` or `GET /a2a/tasks/:id`
(404 when missing/expired). The local server uses an in-memory store
(200 entries, 30-min TTL). The Worker also writes the `A2A_TASKS` Durable
Object room when that binding is present (one shared object, so another
isolate can read the put as soon as the send finishes) and keeps the
`RECENT` KV namespace as the eventual fallback.

```sh
curl -s -X POST localhost:8787/a2a -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":"task-abc","method":"message/send",
       "params":{"message":{"parts":[{"type":"text","text":"We must leverage this."}]}}}'
```

---

## Error codes

### HTTP status codes

| Code | Meaning |
|---|---|
| `400` | Validation error; the body explains it (`invalid JSON body`, `provide one of: text, html, url`, `rules_url must be an http(s) URL…`, `snapshot must be an object with an elements array`, …) |
| `404` | Unknown route; the body lists the known endpoints |
| `405` | Wrong method; `GET /mcp` and `GET /a2a` return 405 with `Allow: POST` |
| `413` | Body over the 1 MB limit |
| `500` | Internal scan failure |
| `501` | `/render-scan {url}` without the optional playwright collector |
| `502` | Upstream fetch failed (unreachable URL, unsupported content-type, over 2 MB, or `rules_url` fetch failure) |

### MCP / A2A JSON-RPC error codes

| Code | Meaning |
|---|---|
| `-32700` | Parse error (invalid JSON) |
| `-32600` | Invalid request (e.g. batch A2A is not supported) |
| `-32601` | Method not found |
| `-32602` | Invalid params (e.g. `scan_text` without `text`, `message/send` with empty text) |
| `-32000` | Server/scan error (e.g. `task not found: <id>` on `tasks/get`) |

### CLI exit codes

As above: `0` clean, `1` error, `2` findings.