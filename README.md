# Lazynext | Signup reviews and private handovers

Lazynext helps web agencies check repaired signup forms on private previews. A team records a request and its fix, checks both the screen and the destination, then asks a separate reviewer to approve that version before handover.

[Try the address mix-up](https://lazynext.com/handover#address-check) · [Try the six-record puzzle](https://lazynext.com/handover) · [Try eight examples](https://lazynext.com/replay) · [Read a handover](https://lazynext.com/sample) · [Prepare a review](https://lazynext.com/pilot) · [Owner workspace](https://dashboard.lazynext.com/workspace)

An approved preview uses a keyboard at two widths. Both attempts must have distinct records in the intended test list during the same observation round. For a supervised agency review, the test address saved by the form must also match the address typed. Uncertainty holds the decision. New contradictory evidence reopens the review. A human still decides whether to accept the work. [Evidence rules and compatibility](docs/delivery/paired-observations.md)

The proposed agency trial costs $450 for two reviews in 30 days. A retest uses one review. Registration, the public waiting list and live payment are closed. No agency or customer information belongs in the examples.

For a separately authorized agency release, the [whole review](docs/delivery/release-set.md) checks two, four or six original records together before relying on approval. The private workspace can compare a saved handover with the current authorized copy without uploading the file. The [owner's study](docs/delivery/field-guide.md) measures whether this saves time against ordinary tests, survives removing one agency and pays for the work.

## Prepare for a first agency

The [public planner](https://lazynext.com/pilot) runs on the visitor’s device. Customer access is closed. Use **Prepare for first agency** in the [owner dashboard](https://dashboard.lazynext.com/workspace) to check the scope and save a private worksheet. Choose **Open workspace** for internal examples and earlier handovers. Keep customer details out of the practice installation.

The [workspace guide](docs/workspace/README.md) covers the local rehearsal, independent review, corrections and handover. A real agency would need a [separate approved installation](docs/workspace/first-agency.md). No invitation, message, payment or live test follows from preparing a worksheet.

The Mac background workers leave automatic promotion, processing of prospective buyers and routine emailed summaries off by default. A named mailbox or connected social account does not turn them on. Backup failure alerts use their own controls. These defaults do not change separate owner-initiated actions or existing cloud schedules.

## Test the field choices offline

Run `make mapping-check` with Node 24. The example compares what the form was given with its final test subscriber. A second example deliberately copies the input and must be held. [Use the check on trusted local mapping functions](docs/delivery/preview-adapter.md#test-the-connection-offline) before wiring the private preview. No account or external service is needed. A correct local example grants no approval.

## Start with a disposable agency

The [December founder decisions](docs/delivery/founder-decisions.md) map the research to working software, tests and the evidence still needed. After installing the demo dependencies, use `make founder-kit` to build and check a private, offline guide with a working example, a printable scope, the buyer calculator and an unstarted fieldbook. Use `make enquiry-demo` to rehearse routing changes with invented records. Neither command contacts prospects or creates a live customer connection.

Use Node 24, Python 3.11 or 3.12, Make and a Chromium browser. In a fresh checkout, install only the demo dependencies first.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install 'playwright>=1.66.1,<2'
.venv/bin/python -m playwright install chromium
npm ci --prefix worker
make demo
```

If an appropriate Chrome installation already exists, set `BROWSER_EXE` to its absolute executable path and skip the browser download. The runner also recognizes standard Chrome locations on macOS and Linux. Installations can use the network. The demo itself uses loopback, temporary databases and fresh test credentials. It reads no fleet secrets. Run it from the checkout, without sourcing a company environment file.

1. Check a fresh company schema, switch between two starter profiles, inspect the owner-only settings and restore an interrupted local upgrade. The local company has no active jobs.
2. Reproduce a visible confirmation with two missing test records.
3. Reconcile the original traces. Simulate a repair and obtain new permission to retest at 390 and 1280 pixels. Watch the reply for 2.5 seconds. Inspect the same page at three more widths without extra submissions.
4. Verify the independent receipt counts and record a clearly simulated review. No production changes, campaigns or charges occur.

To keep a local handover, choose new private filenames. The exporter refuses to overwrite prior evidence.

```sh
mkdir -p .delivery
.venv/bin/python -m verification demo --report .delivery/example.html --audit .delivery/example.json
.venv/bin/python -m verification verify .delivery/example.json
```

| Task | Guide |
| --- | --- |
| Trace the founder recommendations and remaining work | [Implementation and limits](docs/delivery/implementation.md) |
| Prepare a supervised pilot | [Operator and reviewer handbook](docs/delivery/README.md) |
| Compare checks and measure costs | [Evaluation and decision rules](docs/delivery/evaluation.md) |
| Confirm removal of test data | [Removal record and local rehearsal](docs/delivery/closeout.md) |
| Review a private installation | [Owner setup and recovery](docs/delivery/owner-setup.md) |
| Review one to three signup forms together | [Issue through two releases](docs/delivery/release.md) |
| Review goals and limits | [Company profiles](templates/README.md) |
| Prepare an approved pilot scope | [Field guide](docs/delivery/field-guide.md) |
| Understand the original implementation | [OS architecture](#system-architecture) |

**Operational boundary.** `make dev` starts the company fleet and can act on configured systems. The live fleet is separate from the pilot. A member login, a stored template, a clean scan and a sandbox checkout each have a limited meaning. None authorizes testing a client site.

## Check the branch locally

Run `make local-test` from a clean checkout after installing the worker, Python test and browser dependencies. This compiles a local Worker bundle in dry-run mode with a disposable configuration, initializes local D1 and KV, and runs the Python suite including authenticated integration and API checks. It rejects a checkout containing a root `.env`. Use `make local-api-test` for only the API and integration checks. Neither target deploys the application. Running `pytest tests/e2e` directly uses its configured network endpoint.

## Live platform

| Surface | URL | What it is |
|---------|-----|------------|
| Signup reviews | [lazynext.com](https://lazynext.com) | Product, examples, scope and status |
| Private workspace | [Owner entry](https://dashboard.lazynext.com/workspace) | Request, work, independent review, changes and handover |
| Free checker | [checker.lazynext.com](https://checker.lazynext.com) | Accessibility Checker — scan UI and reports (installable PWA) |
| Free checker API | [api.lazynext.com](https://api.lazynext.com) | Scan/report/badge API and test billing + `/mcp` + `/a2a` + `widget.js` |
| AI Slop Checker | [slop-checker.lazynext.com](https://slop-checker.lazynext.com) | AI slop scanner — text/HTML/project + render checks, judge, `/mcp` + `/a2a` + `/rules` (279 patterns) |
| Founder dashboard | [dashboard.lazynext.com](https://dashboard.lazynext.com) | Next.js ops console (passphrase + optional TOTP; installable PWA) |
| Company services | [ai-company.lazynext.com](https://ai-company.lazynext.com) | Public description, scoped services and private operating routes |
| Owner guide | [Product guide](https://dashboard.lazynext.com/products) | The current offer, limits and examples |
| Buyer evidence | [Owner analytics](https://dashboard.lazynext.com/analytics) | Open a small study summary locally. No workbook or handover upload. |
| Status | [status.lazynext.com](https://status.lazynext.com) | Redirects to lazynext.com/status |

## Additional tools

The [Accessibility Checker](https://checker.lazynext.com) and [writing checker](https://slop.lazynext.com) are complementary free tools. The following notes apply to the accessibility scanner in the separate `products/accessibility-checker/` checkout.

- The public checker is a useful first pass. Check `GET /rules` for current rule coverage. A 100 score describes the checks that ran on that state. It does not certify conformance or test an inbox.
- The checker billing routes are in test mode. Use synthetic data only. Test licenses and checkout events never establish collected revenue.
- **Agent surfaces**: `POST /mcp` (JSON-RPC tools `scan_url`/`scan_html`/`get_report`/`list_rules`), `POST /a2a` (`tasks/send`/`tasks/get`), `GET /.well-known/agent.json`, `GET /widget.js` (Shadow-DOM embed) — all sharing the same quota-enforced scan pipeline
- **SDKs**: `sdk/js` (`@lazynext/accessibility-checker`), `sdk/go`, `sdk/python` (with `python -m` CLI: scan/site/report/csv/rules/badge/card)
- The old public waiting list returns HTTP 410 without reading the request body. Existing subscriptions and opt-outs stay separate from this change.

## Table of Contents

1. [Live platform](#live-platform)
2. [Additional tools](#additional-tools)
3. [Overview](#overview)
4. [System Architecture](#system-architecture)
5. [Agent Types and Roles](#agent-types-and-roles)
6. [Workflow and Message Flow](#workflow-and-message-flow)
7. [Reward and Performance System](#reward-and-performance-system)
8. [Technical Stack](#technical-stack)
9. [Installation](#installation)
10. [Configuration](#configuration)
11. [Running the System](#running-the-system)
12. [Project Structure](#project-structure)
13. [Performance and Scaling](#performance-and-scaling)
14. [Production Deployment](#production-deployment)

## Overview

The OS has internal planning, knowledge, coding, review and support roles. Python processes and cloud jobs have different availability. Both depend on credentials, runtime settings and approved actions. A powered-off runner can interrupt local work. Measure availability and support time for the deployment in use.

The pilot operates with a much smaller set of components. The browser can reserve one submission per width. The test inbox can independently confirm the resulting records. A separate reviewer can accept a verified run, reject it or reopen a prior decision. The operator can stop the check, export the chain or erase a revoked ticket. The bridge to an agency issue tracker is an explicit issue ID and a redacted report.

Keep the original fleet, company storage, pilot storage and test inbox isolated. The code does not automatically create customer organizations or provision their access. A template describes the work and sets the buyer profile used in lead scoring. It does not grant credentials.

## System Architecture

### API Layer (Cloudflare Worker)

All state access goes through a single Cloudflare Worker (`worker/`) that fronts D1, KV, and Vectorize. Agents and the dashboard authenticate with a shared bearer token (`API_TOKEN` Worker secret).

- **Endpoints**: `/query`, `/batch` (D1 SQL), `/bus/*` (message streams), `/kv/*` (cache), `/vectorize/*` (embeddings), `/health`
- **Auth**: `Authorization: Bearer <API_TOKEN>` on every request

### Public API + MCP (Gateway)

The owner issues `lzk_*` API keys at `/api/v1/keys` with `read`, `write` or `admin` scopes. D1 stores key hashes in `api_keys` and per-minute request counts in `api_key_windows`. The [platform contract](https://ai-company.lazynext.com/api/v1/openapi.json) covers 153 operations on 124 paths. The [Accessibility Checker](https://checker.lazynext.com/openapi.json) covers 25 operations on 22 paths, and the [AI Slop Checker](https://slop.lazynext.com/openapi.json) covers 17 operations on 17 paths.

- **REST**: `GET /api/v1/health` (public), `GET /api/v1/status`, `GET /api/v1/briefings[/{id}]`, `GET /api/v1/tasks`, `POST /api/v1/tasks` (write), `POST /api/v1/knowledge/search`, `GET /api/v1/agents`
- **MCP**: `POST /mcp` — streamable HTTP transport, spec **2026-07-28** (negotiates older versions). Tools: `company_status`, `list_briefings`, `get_briefing`, `list_tasks`, `list_agents`, `search_knowledge`, `create_task` (write), `publish_message` (write). Resources: `lazynext://briefing/{id}`.
- **Key admin** (admin token only): `POST /api/v1/keys`, `GET /api/v1/keys`, `DELETE /api/v1/keys/{id}`
- **Webhooks**: `POST /api/v1/webhooks` registers an HTTPS endpoint subscribed to bus channels (`*` or csv); every bus publish + briefing insert fans out a signed POST (`x-lazynext-signature`), deliveries logged (`/api/v1/webhooks/deliveries`)
- **Docs**: `GET /api/v1/openapi.json` + Swagger UI at `/api/v1/docs`
- **SDKs**: `core/public_api_client.py` (Python) · `sdk/js/` (JS/TS, `npm i lazynext`) · `sdk/go/` (Go)
- **CLI**: `lazynext` command (installed at `/opt/homebrew/bin/lazynext`) — `status`, `briefings`, `tasks`, `task "…"`, `agents`, `search`, `health`, `mcp-tools`
- **A2A**: `GET /.well-known/agent.json` (agent card, public) + `POST /a2a` — `tasks/send` (write scope) queues real work, `tasks/get` (read scope) reports true state from task_log
- **OAuth 2.0**: `POST /oauth/token` (client_credentials + authorization_code) + `POST /oauth/authorize` (admin-mints scoped `lzk_` keys)
- **Embeddable widget**: `<script src="https://ai-company.lazynext.com/widget.js"></script>` + `<div data-lazynext="status|chat">` — live status card / chat box on any site
- **Chat integrations**: webhook endpoints auto-detect Slack/Discord/Telegram URLs and format messages natively — connect in Settings → Chat integrations
- **Browser extension**: `extension/` — manifest v3, popup shows live status + tasks + queue box (load unpacked → Settings → paste `lzk_` key)
- **Copilot**: `copilot` channel in Conversations — real AI replies via Workers AI

The dashboard is also an installable PWA (manifest + icons) — "Add to Home Screen" / browser install works on mobile and desktop.

### Internal service families

Operational surfaces behind the admin token (not in the public OpenAPI spec — used by the dashboard, agents, and scripts):

- **CRM** — `GET|POST /api/v1/crm/leads`, `PATCH|PUT /api/v1/crm/leads/{id}` — lead capture + pipeline stage management for authorized internal users
- **Support** — `GET|POST /api/v1/support/tickets`, `PATCH|PUT /api/v1/support/tickets/{id}` — ticket queue incl. the `support@lazynext.com` inbound route (Cloudflare email worker → API)
- **Booking** — `GET|POST /api/v1/booking`, `PATCH|DELETE /api/v1/booking/{id}` — sales/demo call scheduling
- **Store** — `GET|POST /api/v1/store/products`, `GET|POST /api/v1/store/orders` — internal product/order ledger
- **Marketing** — `GET|POST /api/v1/marketing/contacts[/{id}]`, `GET|POST /api/v1/marketing/campaigns`, `GET /api/v1/marketing/stats` — contacts, campaign records, and engagement rollups (`totals`/`by_tag`/`recent`) fed by the Brevo webhook (12 events incl. delivered/opened/click/suppression)
- **Signatures** — `POST /api/v1/signwell/send`, `GET /api/v1/signwell/documents`, `GET /api/v1/signwell/events`, `POST /api/v1/signwell/webhook/{token}` — SignWell document send/status/webhook; subscription activation auto-sends `config:signwell_template` when set
- **Connectors** — `GET|POST /api/v1/connectors[/{id}]` — registry + dispatch for the 45-entry connector library (39 credential-present, 6 absent: linkedin, tiktok, snapchat, teams, viber, beehiiv; see docs/connectors.md): x, linkedin, meta, facebook, instagram, threads, bluesky, mastodon, reddit, pinterest, vk, youtube, tiktok, gmb, discord, slack, telegram, matrix, teams, mattermost, zulip, viber, line, devto, hashnode, medium, wordpress, github, gitlab, tumblr, ghost, beehiiv, lemmy, listmonk, ayrshare, postiz, buffer, twilio, whatsapp, brevo, signwell + generic `webhook`. Credentials live in KV `conn:{id}` (403-guarded over HTTP); `core/tools/connectors.py` mirrors the matrix locally. Snapshot 2026-10-13; product PRs #102 and #105 closed (orphan worker / doc boilerplate), #103/#104/#106/#107 review-halted with close dispositions — see ledger Order 2A. Use `! gh pr close` to land when external-writes unblocks.

### Message Bus (D1-backed Streams)

The system uses a D1-backed message bus exposed by the Worker for inter-agent communication. Each channel represents a specific message type or routing destination:

- **Channels**: `ceo.directives`, `cto.tasks.backend`, `cto.tasks.frontend`, `agent.reports`, `qa.alerts`, etc.
- **Consumer Groups**: Emulated in D1 via `bus_offsets` + `bus_deliveries` — each (channel, group) sees every message; within a group each message is delivered to exactly one consumer until acked
- **Role-Based Routing**: CTO publishes tasks to role-specific channels ensuring correct agent assignment
- **Blocking Reads**: Agents poll `/bus/poll` with ~3s long-poll for responsive task processing

### Company Brain (Cloudflare D1)

The [current product description](core/operations/offering.json) is part of the reviewed code. The dashboard and both runtimes use it. The existing `company_brain` row is an operational record for maintaining the separate free checker. Never replace that record with a new business idea, put customer data in it or attribute its figures to the agency offer.

The company database stores the following operational data.

- **Product State**: Product name, description, mission, tech stack
- **Metrics**: Users, revenue, MRR, uptime, error rates, deployment counts
- **Features**: Shipped features, open bugs, user feedback
- **Blockers**: Technical blockers preventing progress
- **Agent Statuses**: Current status and activity of all agents

JSON columns are stored as TEXT and transparently encoded/decoded by `core/cloudflare_client.py`.

**Caching**: Workers KV with 60-second TTL reduces database load for frequent reads.

### Episodic Memory (D1)

Short-term event storage per agent in the `episodic_events` table:

- **Recent Events**: Task started, completed, failed events
- **Retention**: Last 7 days of activity (pruned lazily on writes)
- **Purpose**: Provides context for LLM calls and decision-making

### Knowledge Base (Vectorize + D1)

RAG-powered knowledge retrieval system:

- **Vector Store**: Cloudflare Vectorize for semantic search
- **Chunk Store**: `knowledge_chunks` D1 table holds chunk text; Vectorize metadata links chunk IDs
- **Embeddings**: Free local `sentence-transformers/all-MiniLM-L6-v2` (384 dimensions)
- **Ingestion**: PDF documents parsed with pypdf, chunked, embedded, and stored
- **Query Interface**: Agents query knowledge base when stuck or need context
- **Categories**: Engineering, business, marketing, domain-specific knowledge

### Project Repository

Review platform changes in this repository. The optional checker maintenance queue uses the existing [checker checkout](https://github.com/lazynextai/accessibility-checker). A missing or unknown target holds that work. Neither the deployed task tick nor the local project resolver picks a new product, creates a repository or deploys a new service. Checkout roots and hosting account identifiers remain stable for integrations.

## Agent Types and Roles

### Strategic Agents

#### CEO Agent
- **Model**: Llama-3.3-70b (Cloudflare Workers AI)
- **Responsibilities**: Strategic direction, market analysis, goal setting
- **Output**: Strategic directives with priorities and deadlines
- **Frequency**: Runs every 5 minutes (configurable)
- **Channels**: Publishes to `ceo.directives`

#### CTO Agent
- **Model**: Llama-3.3-70b (Cloudflare Workers AI)
- **Responsibilities**: Technical orchestration, task decomposition, routing
- **Output**: 5-10 executable tasks per directive with acceptance criteria
- **Frequency**: Runs every 2 minutes (configurable)
- **Channels**: Consumes `ceo.directives`, publishes to role-specific task channels

### Engineering Agents

#### Backend Agent
- **Model**: Llama-3.3-70b
- **Responsibilities**: Worker endpoints, database schemas and service logic
- **Capabilities**: Code generation, local sandboxed test execution, file writing, git commits
- **Channels**: Subscribes to `cto.tasks.backend`
- **Output**: Service changes with validation and tests

#### Frontend Agent
- **Model**: Llama-3.3-70b
- **Responsibilities**: Next.js pages, React components, UI implementation
- **Capabilities**: TypeScript/React code generation, file writing
- **Channels**: Subscribes to `cto.tasks.frontend`
- **Output**: TypeScript/React/Next.js code

#### DevOps Agent
- **Model**: Llama-3.3-70b
- **Responsibilities**: CI/CD pipelines, deployments, infrastructure
- **Capabilities**: Cloudflare Pages/Workers deployments, deployment verification, live-URL health monitoring
- **Channels**: Subscribes to `cto.tasks.devops`
- **Output**: wrangler configs, deployment records

#### QA Agent
- **Model**: Llama-3.3-70b
- **Responsibilities**: Continuous testing, health monitoring, bug detection
- **Frequency**: Runs health suite every 15 minutes
- **Channels**: Publishes to `qa.alerts`
- **Output**: Test results, health reports, incident alerts

### Growth Agents

#### Marketing Agent
- **Model**: Llama-3.3-70b
- **Responsibilities**: Content creation, SEO, campaigns, messaging
- **Channels**: Subscribes to `cto.tasks.marketing`
- **Output**: Marketing content, campaign strategies

#### Sales Agent
- **Model**: Llama-3.3-70b
- **Responsibilities**: Outreach, demos, pipeline management
- **Channels**: Subscribes to `cto.tasks.sales`
- **Output**: Sales outreach templates, demo scripts

#### Customer Success Agent
- **Model**: Llama-3.3-70b
- **Responsibilities**: Support, onboarding, feedback processing
- **Channels**: Subscribes to `cto.tasks.customer_success`
- **Output**: Support responses, onboarding guides

### Infrastructure Agents

#### Knowledge Agent
- **Model**: Llama-3.3-70b
- **Responsibilities**: RAG queries, document ingestion, knowledge retrieval
- **Channels**: Subscribes to `knowledge.requests`
- **Output**: Answers to knowledge queries, document summaries

#### HR Agent
- **Model**: Llama-3.3-70b
- **Responsibilities**: Agent scaling, resource allocation, team management
- **Channels**: Subscribes to `hr.requests`
- **Output**: Scaling recommendations, resource allocation plans

#### Finance Agent
- **Model**: Llama-3.3-70b
- **Responsibilities**: Financial reporting, metrics analysis, budget tracking
- **Frequency**: Generates weekly finance reports
- **Output**: Financial reports, revenue analysis

## Workflow and Message Flow

### Agency workflow

The owner prepares the scope, a person records the work, the independent reviewer checks that exact version and the owner decides whether to share. The agency can accept or request changes. Follow [the workspace guide](docs/workspace/README.md). A status, draft, AI suggestion or internal engineering task cannot accept the result.

### Internal maintenance

The local roles exchange directives, tasks and reports. Review the actual task, branch, test result and change before accepting a completion claim. A failed or missing project lookup leaves the existing service alone. New release publication uses the reviewed code, protected configuration and separate owner approval. See [the operating guide](docs/resumption-review.md) and [the current release evidence](docs/delivery/founder-decisions.md).

### Retry and Escalation Protocol

Each agent implements a sophisticated retry mechanism:

1. **Attempt 1**: Standard execution with full context
2. **Attempt 2**: Enhanced context with RAG knowledge base query
3. **Attempt 3**: Knowledge request escalation to Knowledge Agent
4. **Attempt 4**: Task decomposition into subtasks
5. **Attempt 5**: Escalation to HR Agent for reassignment

Failed tasks are marked as `escalated` after 5 attempts and logged for review.

## Reward and Performance System

### Performance Scoring

The `PerformanceScorer` evaluates each completed task using weighted signals:

| Signal | Weight | Description |
|--------|--------|-------------|
| QA Pass Rate | 30% | Whether QA tests passed |
| Time Efficiency | 20% | Actual time vs estimated time |
| No Regressions | 20% | No breaking changes introduced |
| Code Quality | 15% | Code validation and structure |
| Attempt Count | 15% | Fewer retries = higher score |

**Scoring Formula**: `score = Σ(signal × weight) × 100`

**Score Ranges**:
- 90-100: Elite performance
- 75-89: Good performance
- 50-74: Acceptable, needs improvement
- 0-49: Poor, requires correction

### Reward Engine

The `RewardEngine` processes performance scores and injects context into agent memory:

**Elite Performance (90-100)**:
- Reward prompt: "Excellent work. Your approach was effective. Keep this momentum."
- Stored in agent's reward history
- Used as positive reinforcement in future tasks

**Good Performance (75-89)**:
- Reward prompt: "Good result. Task completed successfully. Consider optimizing approach."
- Stored in reward history
- Encourages continued improvement

**Acceptable Performance (50-74)**:
- Correction prompt: "Review: Consider alternative approaches. Improve for next time."
- Stored in correction history
- Guides agent toward better strategies

**Poor Performance (0-49)**:
- Recovery prompt: "Learning moment. What went wrong: [error]. Try: [lesson]."
- Triggers knowledge base download for learning
- Stored in correction history for pattern learning

### Agent Memory Integration

Rewards and corrections are stored in `agent_memories` table:

- **Reward History**: JSON array of positive feedback prompts
- **Correction History**: JSON array of improvement guidance
- **Performance Score**: Running average of task scores (0-100)
- **Patterns Learned**: Array of learned patterns and strategies

Agents use this memory to improve performance over time, referencing successful approaches and avoiding past mistakes.

### Milestone Rewards

When significant milestones are achieved (e.g., first deployment, 100 users, revenue milestone), the reward engine broadcasts celebration prompts to all agents, reinforcing positive behavior across the organization.

## Technical Stack

### Core Infrastructure

| Component | Technology | Purpose |
|-----------|------------|---------|
| Language | Python 3.11+ | Agent runtime and core logic |
| LLM Provider | Cloudflare Workers AI | Language model for all agents |
| Database | Cloudflare D1 (SQLite) | Persistent company state and task logs |
| Cache | Cloudflare Workers KV | Company brain cache (60s TTL) |
| Message Bus | Cloudflare D1 via Worker | Streams + consumer-group emulation |
| Vector Store | Cloudflare Vectorize | Knowledge base embeddings |
| Chunk Store | Cloudflare D1 | Knowledge chunk text |
| Embeddings | sentence-transformers/all-MiniLM-L6-v2 | Free local embeddings (384 dimensions) |

### Company model settings

| Role | Model | Cost | Decision scope |
|------------|-------|------------------------------|-----------|
| Company agents | Workers AI, as configured | Usage depends on account limits | Optional assistance. Human approval stays separate. |

### Development Tools

| Tool | Purpose |
|------|---------|
| TypeScript / Workers | API endpoints and evidence checks |
| Playwright | Preview tests and local browser checks |
| Next.js | Frontend dashboard framework |
| Wrangler | Cloudflare Worker deployment + resource management |
| uv / Poetry | Python dependency management |
| Structlog | Structured logging |
| Pydantic | Data validation and settings |

### External Integrations

| Service | Purpose | Required |
|---------|---------|----------|
| Cloudflare Workers AI | LLM provider | Built-in |
| Cloudflare (Worker + D1 + KV + Vectorize + Pages + Containers) | All persistent state and deployments | Yes |
| GitHub | Remote repos, push triggers, Actions CI monitoring | Optional |
| Brevo | Authorized service notifications and separate operator-controlled email | Optional |
| Dodo Payments | Product subscriptions, trials, discounts, billing webhooks | Optional (test mode) |
| SignWell | Separate document-signing integration | Optional |
| Serper | Google search for CEO market research | Optional |
| Cloudflare Container | Code execution sandbox | Built-in |

The agency site and workspace use Cloudflare Workers and static assets. The dashboard uses Next.js through OpenNext. A separate container runs authorized code checks. Briefings are available on the dashboard.

## Installation

The following sections are for an operator preparing a separate company OS. The release demo and the narrow hosted pilot do not require a fleet. Before enabling any live runtime, replace organization-specific account IDs, database names, product origins, sender addresses and connector destinations with reviewed settings for the authorized environment. The existing infrastructure configuration belongs to the original installation.


### Prerequisites

- **Operating System**: macOS or Linux
- **Python**: 3.11 or 3.12 (3.13+ untested with sentence-transformers)
- **Node.js**: 24 recommended for the worker, dashboard and local test harness
- **Cloudflare account**: For D1, KV, Vectorize, and Workers
- **Git**: For version control

### Required Services

1. **Cloudflare Account**: [cloudflare.com](https://cloudflare.com)
   - API token (`CF_API_TOKEN`) with edit perms for Workers Scripts, Workers KV, D1, Vectorize
   - Account ID (`CF_ACCOUNT_ID`) from the dashboard sidebar

2. **LLM brain**: Cloudflare Workers AI (Llama-3.3-70b) — runs via the company
   worker. Check usage against the account allowance before enabling it.

### Company infrastructure for a new installation

Run `make setup` and `make local-test` in a clean checkout for development. Use the following infrastructure instructions only when provisioning a separate new installation. A local exercise does not require a cloud account. Preserve existing installations and their backup settings.

```bash
# Clone repository
git clone https://github.com/lazynextai/Autonomous-AI-Company-OS.git
cd Autonomous-AI-Company-OS

# Copy environment template
test -e .env || cp .env.example .env

# Edit .env: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_DEPLOY_TOKEN

# Install dependencies (uses uv)
make setup
# or: uv venv --python 3.12 .venv && uv pip install -e . --python .venv/bin/python

# Create Cloudflare resources (D1, KV namespace, Vectorize index)
make worker-resources
# Copy the printed resource IDs into worker/wrangler.toml

# Set the shared Worker secret
cd worker && npx wrangler secret put API_TOKEN && cd ..

# Apply the D1 schema and deploy the Worker
make worker-migrate
make worker-deploy

# Set CLOUDFLARE_API_URL + CLOUDFLARE_API_TOKEN in .env to the deployed worker URL
# and the secret you chose above

# Validate configuration
make validate-env
```

## Configuration

### Required Environment Variables

| Variable | Description | Example |
|----------|-------------|---------|
| `CLOUDFLARE_API_URL` | Deployed Worker URL | `https://ai-company-os.you.workers.dev` |
| `CLOUDFLARE_API_TOKEN` | **Worker bearer token** — the secret agents/scripts send to the Worker | any long random string |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID | `abc123...` |
| `CLOUDFLARE_DEPLOY_TOKEN` | Real Cloudflare REST token — wrangler/deploys only; **not** the same value as `CLOUDFLARE_API_TOKEN` | `cfut_...` |

> `CLOUDFLARE_API_TOKEN` is the bearer for *your* Worker; wrangler rejects it. `CLOUDFLARE_DEPLOY_TOKEN` authenticates to *Cloudflare*. Deploy commands map it in, e.g. `CLOUDFLARE_API_TOKEN="$CLOUDFLARE_DEPLOY_TOKEN" npx wrangler deploy`.

### Optional Environment Variables (services)

| Variable | Description |
|----------|-------------|
| `BREVO_API_KEY` | Email sequences, campaigns, engagement tracking |
| `DODO_API_KEY` / `DODO_API_BASE` / `DODO_PRODUCT_*` / `DODO_WEBHOOK_SECRET` | Billing — test-mode keys until the live flip |
| `SIGNWELL_API_KEY` | Subscription signing documents |
| `GITHUB_TOKEN` | Repo/PR access for agents |
| `SERPER_API_KEY` | Market research search |
| `DASHBOARD_PASSPHRASE` / `DASHBOARD_SESSION_TOKEN` | Founder dashboard login |
| `FOUNDER_EMAIL` | Alert/briefing recipient |
| `LAZYNEXT_API_KEY` | Enables authed public-API tests (`lzk_*` key) |

### Optional Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `LLM_MODEL` | Brain model (Workers AI) | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| `PRODUCTS_BASE_DIR` | Base directory for product repos | `./products` |
| `KNOWLEDGE_BASE_DIR` | Knowledge base PDF directory | `./knowledge_base` |
| `CEO_LOOP_INTERVAL` | CEO strategic loop interval (seconds) | `300` |
| `CTO_LOOP_INTERVAL` | CTO orchestration loop interval (seconds) | `120` |

### Database Schema

Use the full ordered set in `db/migrations/`. With the Worker dependencies
installed, rehearse on a disposable local D1 store from the repository root.

```sh
store=$(mktemp -d)
node worker/scripts/apply-schema.mjs --local --persist-to "$store"
node worker/scripts/apply-schema.mjs --local --persist-to "$store"
```

The second run skips existing campaign columns. A failed statement stops the
runner. For a planned remote installation, `make worker-migrate` uses the D1
database configured in the Worker. Review the target and backup before running
the remote command. The schema includes campaign segments, email events,
scheduled social posts, scan statistics and signing requests alongside the
core application tables.

Apply `017_api_key_windows.sql` before deploying the gateway update. It
creates a counter table without altering existing API keys. REST, MCP and A2A
share each key's per-minute budget. The gateway returns HTTP 429 with
`Retry-After` for an exhausted budget and HTTP 503 when authorization storage
is unavailable. A new minute reuses the same row. Rolling back the Worker
leaves the table unused.

- `company_brain`: Single row with full company state
- `agent_memories`: Per-agent performance and memory
- `task_log`: All tasks with status and results
- `milestone_log`: Achieved milestones
- `bus_messages` / `bus_deliveries` / `bus_offsets`: Message bus streams + consumer groups
- `episodic_events`: Agent + company event feeds
- `knowledge_chunks`: RAG chunk text (embeddings in Vectorize)
- `download_history`: Knowledge downloader history

## Running the System

### Authorized fleet operation

```bash
# Start all agents (talks to the deployed Worker)
make dev
# or: set -a; source .env; set +a; .venv/bin/python scripts/run_agents.py

# In separate terminal, start dashboard
make dashboard
# or: cd dashboard && npm run dev
```

The system runs in foreground. Press `Ctrl+C` to stop. In production the fleet is launchd-supervised (`com.lazynext.fleet`, KeepAlive) — `pkill -f run_agents.py` is the *restart* (KeepAlive respawns exactly one; never run a manual instance alongside it). Health checks run via `com.lazynext.healthcheck` every 15 min.

### Maintenance target

Use a pre-existing, independently checked checkout under `PRODUCTS_BASE_DIR/accessibility-checker`. The project name, repository, fetch target and push target must identify the free checker. Empty configuration is a hold. A legacy project reference can identify the same checker without redefining the business. Keep deployments, publication and customer actions separate.

## Project Structure

```
lazynext/
├── agents/                    Agent implementations
│   ├── strategic/            CEO, CTO agents
│   ├── engineering/          Backend, Frontend, DevOps, QA agents
│   ├── growth/               Marketing, Sales, Customer Success agents
│   └── infrastructure/       Knowledge, HR, Finance agents
├── core/                      Core infrastructure
│   ├── llm/                  Workers AI client, local embeddings
│   ├── memory/               Company brain, agent memory, episodic memory
│   ├── messaging/            D1-backed bus, channels, message schemas
│   ├── knowledge/            RAG engine (Vectorize), document ingestion
│   ├── operations/           Task tracker, task log persistence
│   ├── evaluation/           Performance scorer, reward engine
│   ├── tools/                Code writer, validator, file manager, git manager,
│   │                         connectors.py (see the current connector catalogue)
│   └── watchdog/             Deadlock detector, health monitoring
├── worker/                    Cloudflare Worker API layer (D1 + KV + Vectorize)
│   └── src/billing.ts         Dodo subscriptions, trials, discounts, webhooks
├── db/                        D1 migrations
├── dashboard/                 Next.js Founder control panel (dashboard.lazynext.com)
├── extension/                 Browser extension (manifest v3)
├── marketing/                 Marketing site source (lazynext.com)
├── ops/                       Ops workers (status-redirect, launchdeck-redirect)
├── scripts/                   run_agents, validate_env, seed_knowledge
├── sdk/                       Platform SDKs — js/ (npm lazynext), go/
├── tests/                     Unit and integration tests
└── products/                  Product repos (one per product_name)
    └── accessibility-checker/ Live product — mirrored to
                               github.com/Lazynext-AI/accessibility-checker
        ├── worker.js          Product API routes
        ├── src/rules/         automated rules and interactive checks
        ├── src/agent_surfaces.js  MCP / A2A / agent card / widget.js
        ├── sdk/{js,go,python} Product SDKs (+ python CLI)
        └── index.html         Scan UI (PWA)
```

## Performance and Scaling

### Optimization Strategies

The workspace can suggest a plan, draft or review questions on request when enabled. It cannot approve work. The evidence checks are deterministic. Measure model costs separately.

**Caching**: 
- A short cache for company status can reduce repeat database reads. Measure the hit rate under the intended load.
- Episodic memory: D1 `episodic_events` table with lazy pruning

**Message Bus**:
- ~3-second long-poll balances responsiveness and request volume
- Acknowledge processed messages and reconcile ambiguous effects before retrying. The bus cannot prove exactly one downstream change.
- Multiple consumers need contention, duplicate delivery and recovery tests before increasing concurrency.

**Status Updates**:
- Throttled to maximum once per 60 seconds per agent
- Reduces D1 write load significantly

### Rate Limiting

Workers AI brain runs via the company worker /agent/generate:

- **Backoff Strategy**: Exponential backoff (15s → 30s → 60s → 90s → 120s)
- **Retry Count**: Up to 5 retries before failure
- **Error Handling**: Graceful degradation with error logging

### Cost Optimization

Account for browser time, storage, message delivery, monitoring, failed attempts, rework and staff time. Report cost per independently accepted check alongside total costs. A provider estimate alone omits the labor and exceptions.

**Optimization Tips**:
- Increase `CEO_LOOP_INTERVAL` and `CTO_LOOP_INTERVAL` for production
- Use the light model for non-critical tasks
- Cache company brain reads aggressively
- Batch operations where possible

## Production Deployment

### Existing services

1. Check identities, versions, bindings, storage, access controls, allowed origins, usage limits and timers. Compare them again after release. Keep a rollback reference. Do not create replacement databases for an in-place release.
2. Run the isolated checks above and compare the tested tree with the reviewed commit. Use [the dashboard build](dashboard/README.md), [the workspace instructions](docs/workspace/README.md) and the existing private configurations. The dashboard needs its server code, owner session and private service bindings. A static upload is insufficient.
3. Test an authenticated page and a missing page. Confirm the public examples, private workspace refusal and actual public assets. Verify no messages, payments, invitations or customer tests were enabled. Verify the monitoring and recovery configuration separately.

### Backups

The encrypted weekly company database export and [hourly private history](ops/history-drive/README.md) have different coverage. Neither provides a complete copy of the workspace. Use the [recovery guide](docs/disaster_recovery.md) and check the intended installation before relying on recovery.

### Horizontal scaling

Measure cost per complete review including setup, retries, support and follow-up. Check exclusive claims, tenant isolation, duplicate handling and recovery before increasing concurrency. A low time per synthetic submission cannot establish field capacity. Keep one supervised local fleet process per working tree. Use independent disposable environments for capacity tests.

### Monitoring

- **Structured Logs**: All operations logged with structured data
- **Task Tracking**: All tasks logged in `task_log` table
- **Performance Metrics**: Agent performance scores tracked
- **Health Checks**: Deadlock detector monitors agent health
- **Deployment Verification**: Automatic smoke tests after deployments

## License and provenance

The historical README referred to MIT. This root checkout does not include an accompanying OS license file. Confirm rights with the relevant owners before redistributing the OS or relicensing contributions. The companion checker has separate terms in its own checkout. The copy checker has its own [license](ai-slop-checker/LICENSE), [notice](ai-slop-checker/NOTICE.md) and [attributions](ai-slop-checker/ATTRIBUTIONS.md). Check each component separately.
