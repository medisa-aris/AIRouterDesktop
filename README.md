# AI Router — Multi-LLM Smart Routing Desktop Assistant

> **Route every message to the best AI model automatically.** AI Router is a Windows desktop application that intelligently dispatches your prompts across Claude, OpenAI GPT, Kimi, and local Ollama models — picking the right model for each task while streaming responses in real time.

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Architecture](#architecture)
- [Built-in Models](#built-in-models)
- [Getting Started](#getting-started)
- [Configuration](#configuration)
- [Routing Engine](#routing-engine)
- [AI Proxy Gateway](#ai-proxy-gateway)
- [Proxy Monitor](#proxy-monitor)
- [Connectors](#connectors)
- [Workspace System](#workspace-system)
- [Web Crawler RAG](#web-crawler-rag)
- [Token Usage & Cost Tracking](#token-usage--cost-tracking)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Build & Release](#build--release)
- [Development](#development)

---

## Overview

AI Router sits between you and multiple LLM providers. Instead of choosing a model manually for every message, it analyses your intent — is this a coding task? a long document? a quick question? — and dispatches it to the provider best suited for that job, then streams the response back instantly.

With the **AI Proxy Gateway**, any external tool, IDE extension, or automation script can connect to `localhost:{port}` using a standard API format (OpenAI, Anthropic, Ollama, or Kimi dialect) and benefit from the same intelligent routing, session history, and cost tracking — without touching a line of integration code.

All API keys, settings, conversations, and workspace data are stored **locally** in SQLite and the Windows Credential Store. Nothing leaves your machine except the API calls themselves.

---

## Features

### 🤖 Intelligent Multi-Model Routing
- **Three routing engines:** heuristic classifier, rule-based (custom rules), and hybrid (rules + LLM classifier fallback)
- **LLM-based classifier:** designate any enabled model to read each prompt and decide the best routing target
- **Custom rule builder:** create priority-ordered rules with conditions (task category, message length, code/URL detection, model tier, speed/quality/cost scores)
- **AI-generate rules:** describe routing preferences in plain language; a selected model generates the rule set for you
- **Fallback chain:** define an ordered list of fallback models if the primary fails or rate-limits
- **Manual override:** pin any conversation to a specific model

### 💬 Chat Interface
- Real-time **SSE streaming** from all providers
- **Markdown rendering** with syntax-highlighted code blocks (highlight.js, GitHub theme, dark-mode token overrides)
- **Mermaid diagram rendering** — fenced ` ```mermaid ``` ` blocks render as live SVG diagrams
- **Routing inspector** panel showing Phase 1 decision (category, signals, ranked models with confidence bars) and Phase 2 execution
- **Conversation history** with sidebar, rename, and delete — proxy sessions appear here automatically with a proxy badge
- **Workspace file attach button** — opens a panel to upload and toggle files per request

### 🔀 AI Proxy Gateway *(new)*
- Embed a local HTTP server that speaks standard LLM API formats — no code changes in your tools
- **Four dialects:** OpenAI (`/v1/chat/completions`), Anthropic (`/v1/messages`), Ollama (`/api/chat`), Kimi (`/v1/chat/completions`)
- Every incoming request is routed through the same RouterEngine that powers the chat UI — model hints in the request are **ignored**; routing is always content-based
- Sessions are tracked with a composite key (`endpoint + source IP + optional X-Session-ID header`) and appear in the Chat sidebar automatically
- Optional **bearer token** authentication per endpoint (token stored as SHA-256 hash; raw token never persisted)
- **Workspace mapping** per endpoint — injects workspace memory and files into every proxied request
- Configurable **session TTL** (5–480 minutes); after inactivity, the next request opens a new conversation
- Configured and toggled from **Configuration → AI Proxy**

### 📡 Proxy Monitor *(new)*
- **Live Feed** tab — real-time animated event cards showing `Received → Routing → Streaming → Done` per request, with provider badge, routing reason, token count, latency, and cost
- Click any card to open a **detail modal** with the full request breakdown: dialect, source, session, routing decision, token metrics, and cost
- Live feed persists across navigation — events accumulate even while you're on another page
- **Analytics** tab — monthly cost by provider (stacked bar), request split donut chart, token volume by model, with date-range and provider filters

### 🗺️ Route Process Visualisation
Three visualisation modes for watching Phase 1 + Phase 2 in action:
- **Pipeline** — animated node graph (Ingest → Analyse → Score → Connector check → Dispatch → Respond)
- **Decision tree** — SVG arc diagram showing model confidence scores
- **Timeline** — millisecond-level event log with per-phase latencies

### 🗂️ Workspace System
- Folder-based workspaces with **persistent memory** (stored as `<workspace>/.llm-router/memory.md`)
- **Files Memory** — upload `.md`, `.txt`, or `.csv` files (max 25 MB each); CSV files are automatically converted to Markdown tables
- Toggle individual files on/off to include or exclude them from every AI request
- All active workspace memory and enabled files are prepended to `systemPrompt` before every request

### 🌐 Web Crawler RAG
- **Connector-decision block** (Phase 1.5) detects when a message needs live web data
- Queries a configurable **search API** (Brave, Bing, Google PSE, or SerpAPI) for up to 50 URLs
- Fetches, classifies, and batch-summarises pages; injects summary as web context into the prompt
- Persists crawl summaries to workspace memory

### ⚙️ Configuration
- **API Connections** — per-provider API key management with test-connection validation
- **Model Registry** — add, edit, and delete custom models with full metadata
- **Routing Strategy** — engine picker with editors for classifier model and rule set
- **Data Crawler** — enable/disable, provider selection, search API key, token budget
- **Standard Connectors** — granular per-connector toggles
- **AI Proxy** *(new)* — global proxy toggle, endpoint CRUD, dialect/port/workspace/auth/TTL settings

### 🔌 Standard Connectors
Opt-in code execution capabilities — all **disabled by default**:

| Connector | Capability |
|-----------|-----------|
| File access | Read / write / list files, scoped to active workspace |
| PowerShell | Execute PowerShell commands (Windows) |
| Bash / WSL | Execute Bash commands via WSL or Git Bash |
| HTML preview | Render HTML in a sandboxed window (no network access) |
| Python | Execute Python scripts locally |
| Web Crawler | Search + fetch + summarise web pages (read-only) |

### 📊 Token Usage Dashboard
- Month-to-date spend across all routed models
- Per-model breakdown with input/output token counts
- KPI cards: total spend, average cost per request, top model
- Configurable monthly budget cap with percentage alert threshold

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│  Renderer  (React 19 + TypeScript)                                    │
│                                                                        │
│  ChatView                                                              │
│    Phase 1:   classify()  /  evaluateRules()  /  classifyRoute()      │
│    Phase 1.5: decideConnectors() ──► webcrawler (if enabled)          │
│    Phase 2:   streamChat() IPC ──► provider dispatch                  │
│                                                                        │
│  Pages: Chat · Workspace · Route process · Token usage ·              │
│         Proxy Monitor · Configuration                                  │
└──────────────────────────┬─────────────────────────────────────────┘
                           │  contextBridge  (IPC)
┌──────────────────────────▼─────────────────────────────────────────┐
│  Main process  (Electron / Node.js)                                  │
│                                                                       │
│  providers/   claude · openai · kimi · ollama                        │
│  connectors/  file · powershell · bash · html · python               │
│               webcrawler  (search → fetch → summarise)               │
│  proxy/       server.ts · session.ts · router.ts                     │
│               dialects/  openai · anthropic · ollama · kimi          │
│  summarize.ts  shared one-shot summarisation                         │
│                                                                       │
│  db.ts  node:sqlite                                                   │
│    conversations · messages · usage_records · api_keys               │
│    settings · models · workspaces · workspace_files                  │
│    connector_audit                                                    │
│    proxy_endpoints · proxy_sessions · proxy_request_log  (new)       │
└──────────────────────────────────────────────────────────────────────┘
         ▲
         │  HTTP  127.0.0.1:{port}
┌────────┴──────────────────────────────────────────────────────────┐
│  External clients (optional)                                        │
│  LangChain · IDE extensions · curl · scripts · automation          │
│  — any tool speaking OpenAI / Anthropic / Ollama / Kimi format    │
└───────────────────────────────────────────────────────────────────┘
```

### Two-Phase Flow

| Phase | Name | What happens |
|-------|------|-------------|
| **1** | Decide | Intent classified → models scored → routing decision produced |
| **1.5** | Connector check | Detects need for live web data; runs crawler pipeline if enabled |
| **2** | Serve | Selected provider called via SSE; tokens forwarded to renderer in real time |

The proxy gateway uses the same Phase 1 + 2 flow. The incoming API dialect is translated to an internal `StreamRequest`; the `RouterEngine` runs normally; the response is serialised back in the caller's expected format.

---

## Built-in Models

| Model | Provider | Tier | Context | Strengths |
|-------|----------|------|---------|-----------|
| Claude Opus 4.5 | Anthropic | Frontier | 200 K | Reasoning, code, vision |
| Claude Sonnet 4.5 | Anthropic | Balanced | 200 K | Code, writing, vision |
| GPT-5 | OpenAI | Frontier | 400 K | Reasoning, vision, writing |
| GPT-5 mini | OpenAI | Fast | 400 K | Chat, writing |
| Kimi K2 | Moonshot AI | Long-context | 256 K | Long docs, chat, writing |
| Llama 3.2 (3B) | Ollama (local) | Fast | 128 K | Chat, reasoning |
| Llama 3.1 (8B) | Ollama (local) | Balanced | 128 K | Chat, code |
| Mistral 7B | Ollama (local) | Fast | 32 K | Chat, code |
| Code Llama | Ollama (local) | Balanced | 16 K | Code |

Custom models can be added in **Configuration → AI config → Model registry** — any OpenAI-compatible endpoint is supported.

---

## Getting Started

### Prerequisites

- **Windows 10 1809+** or Windows 11
- **Node.js 22+**
- **Ollama** (optional, for local models) — [ollama.com](https://ollama.com)

### Install & run

```bash
# Clone the repository
git clone <repo-url>
cd "LLM Router desktop App"

# Install dependencies
npm install

# Start in development mode (Vite dev server + Electron)
npm run dev
```

### First-time setup

1. Launch the app — it opens on the **Chat** page
2. Press **Ctrl+Shift+F** to open **Configuration → AI config**
3. Under **API Connections**, paste at least one API key and click **Connect**
4. Return to Chat — the router is now live

---

## Configuration

### API Keys

| Provider | Where to get a key |
|----------|--------------------|
| Anthropic (Claude) | [console.anthropic.com](https://console.anthropic.com) |
| OpenAI (GPT) | [platform.openai.com](https://platform.openai.com) |
| Moonshot AI (Kimi) | [platform.moonshot.cn](https://platform.moonshot.cn) |
| Ollama | No key needed — enter the endpoint URL (`http://localhost:11434` by default) |

Keys are stored encrypted via `safeStorage` (Windows DPAPI). They are never logged or transmitted to any third party.

### Routing Strategy

Three decision engines available in **Configuration → AI config → Routing Strategy**:

| Engine | Description |
|--------|-------------|
| **Classifier model** | A selected model reads each prompt and picks the best routing target. Click **Configure classifier →** to choose the model. |
| **Rule-based** | Priority-ordered rules with AND-logic conditions. Build rules manually or use **✦ Generate with AI** to generate them from a plain-language description. |
| **Rules + classifier fallback** | Rules fire first; the classifier handles anything that doesn't match. Both editors are available simultaneously. |

### Data Crawler

In **Configuration → General → Data Crawler**:

1. Enable the toggle
2. Select a search provider and paste the API key; click **Save key** to validate
3. Enable the **Web Crawler** connector in the Connector permissions section above
4. Set the **Crawl summary token budget** (default: 1500 tokens)

---

## Routing Engine

### Heuristic Classification

The `classify()` function detects intent from keywords and message length:

| Category | Keywords / signals |
|----------|-------------------|
| Code | `code`, `function`, `bug`, `refactor`, `sql`, `typescript`, `python`, ... |
| Reasoning | `prove`, `step by step`, `trade-off`, `why`, `architecture`, `plan`, ... |
| Writing | `write`, `draft`, `email`, `poem`, `blog`, `caption`, ... |
| Vision | `image`, `photo`, `screenshot`, `diagram`, ... |
| Long-context | `summarize`, `transcript`, `entire`, `pages`, or message > 600 chars |
| Quick chat | message < 80 chars |

Each model is scored across **quality × quality-signal**, **speed × speed-signal**, **cost × cost-signal**, and **context-window bonus** — the highest total score wins.

### Custom Rules

Rule conditions support the following fields:

| Field | Description | Operators |
|-------|-------------|-----------|
| `category` | Detected task category | `eq`, `neq`, `contains` |
| `messageLength` | Character count of the message | `gt`, `gte`, `lt`, `lte` |
| `hasCode` | Message contains code keywords | `eq` (`true`/`false`) |
| `hasUrl` | Message contains a URL or domain | `eq` (`true`/`false`) |
| `tier` | Target model's tier label | `eq`, `neq` |
| `speed` | Target model's speed score (1–5) | all numeric |
| `quality` | Target model's quality score (1–5) | all numeric |
| `cost` | Target model's cost-efficiency score (1–5) | all numeric |

Rules are processed in ascending priority order; the first full match wins.

---

## AI Proxy Gateway

The AI Proxy Gateway turns AI Router into a local LLM API server. Any tool that speaks a standard LLM dialect can connect to `localhost:{port}` and have its requests routed through the same RouterEngine — with sessions tracked in the Chat history and usage recorded in the analytics dashboard.

### How it works

```
External client  ──►  127.0.0.1:{port}  (proxy server)
                            │
                    DialectAdapter.parseRequest()
                            │
                    SessionManager  →  resolve / create session
                            │
                    WorkspaceService  →  inject memory + files (if mapped)
                            │
                    RouterEngine.route()  →  select best model
                            │
                    ILLMProvider.stream()  →  SSE / NDJSON response
                            │
                  DialectAdapter.serialize()  ──►  client receives tokens
```

The `model` field in the incoming request is **intentionally ignored** — routing is always decided by message content through the router, not by the caller's model hint.

### Enabling the proxy

1. Open **Configuration → AI Proxy**
2. Toggle **Enable AI Proxy** to ON — the server starts within 500 ms
3. Click **+ Add Endpoint** and configure:
   - **Dialect** — the API format your client expects
   - **Port** — loopback port to listen on (default varies by dialect)
   - **Workspace mapping** (optional) — injects workspace context into every request
   - **Session TTL** — inactivity threshold before a new conversation is created
   - **Bearer token** (optional) — click *Generate Token*, copy it once, and use it as `Authorization: Bearer <token>`

### Supported dialects

| Dialect | Default Port | Endpoint | Stream Format |
|---------|-------------|----------|---------------|
| OpenAI | 8080 | `POST /v1/chat/completions` | SSE `data: {...}` |
| Anthropic | 8081 | `POST /v1/messages` | SSE events |
| Ollama | 11434 | `POST /api/chat` | NDJSON |
| Kimi | 8082 | `POST /v1/chat/completions` | SSE `data: {...}` |

### Test commands

```powershell
# Health check
curl.exe http://127.0.0.1:11434/health
# → {"status":"ok","dialect":"ollama","proxy":"llm-router"}

# Ollama dialect (use --globoff to avoid curl brace-expansion on Windows)
curl.exe --globoff http://127.0.0.1:11434/api/chat `
  -H "Content-Type: application/json" `
  -d '{"model":"any","messages":[{"role":"user","content":"Hello"}],"stream":false}'

# PowerShell native (recommended for scripting)
$body = @{
  model    = "any"
  messages = @(@{ role = "user"; content = "Write a Python hello world" })
  stream   = $false
} | ConvertTo-Json -Compress

Invoke-RestMethod -Uri http://127.0.0.1:11434/api/chat `
  -Method POST -ContentType "application/json" -Body $body

# OpenAI dialect with bearer token
curl.exe --globoff http://127.0.0.1:8080/v1/chat/completions `
  -H "Content-Type: application/json" `
  -H "Authorization: Bearer <your-token>" `
  -d '{"messages":[{"role":"user","content":"Explain async/await"}]}'
```

### LangChain / SDK integration

```python
# Python — LangChain pointing at the proxy
from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    base_url="http://127.0.0.1:8080/v1",
    api_key="your-proxy-token",   # or "none" if auth is disabled
    model="any",                  # ignored by the router
)
response = llm.invoke("Explain the OSI model")
```

```typescript
// TypeScript — openai SDK pointing at the proxy
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "http://127.0.0.1:8080/v1",
  apiKey: "your-proxy-token",
});

const stream = await client.chat.completions.create({
  model: "any",
  messages: [{ role: "user", content: "Write a React component" }],
  stream: true,
});
```

### Session management

Sessions are identified by a composite key:

| Condition | Key used | Effect |
|-----------|----------|--------|
| Request includes `X-Session-ID` header | `{endpoint}::{X-Session-ID}` | Explicit multi-turn control |
| No session header | `{endpoint}::{source-ip-hash}` | Automatic per-client continuity |
| TTL expired since last request | New key | Fresh conversation |

Each session maps to a conversation visible in the **Chat** sidebar, marked with a proxy badge icon (italic title, accent left-border).

### Security

- Proxy binds to `127.0.0.1` (loopback) only — never exposed to the network by default
- Bearer tokens are stored as SHA-256 hashes; raw tokens are shown once at creation and never stored
- Provider API keys are never forwarded to proxy callers
- Request body size limited to 4 MB

---

## Proxy Monitor

Open via the **Proxy Monitor** nav item or **Ctrl+Shift+P**.

### Live Feed

Displays the last 50 proxy requests as animated event cards:

- Each card shows the dialect, source IP, selected model (with provider colour), routing reason, token count, cost, and latency
- Cards animate through stages: **Received → Routing → Streaming → Done** with colour-coded stage pills
- **Click any card** to open a detail modal showing:
  - Stage timeline with animated node dots
  - Full request info (dialect + endpoint path, source, session ID, timestamp)
  - Routing decision (selected model with provider label, routing reason)
  - Metrics (input tokens, output tokens, total tokens, estimated cost, total latency)
  - Error details (if the request failed)
- The live feed **persists across navigation** — events accumulate in the background while you're on other pages
- Detail modal auto-updates in real time if the request is still in flight when you open it

### Analytics

- **Monthly Cost by Provider** — stacked bar chart per month, colour-coded by provider
- **Request Split** — animated donut chart by provider with totals
- **Token Volume** — bar chart of input + output tokens by model for the current month
- **KPI cards** — total cost, total requests, total tokens for the selected period
- **Filters** — date range presets (This Month / 3 Months / 6 Months) and per-provider checkboxes

---

## Connectors

Connectors give routed models access to local resources. When a model outputs a supported code block, a **▶ Run** button appears in the chat — click to execute (destructive actions show an approval dialog first).

```python
# With the Python connector enabled, this block gets a Run button
for i in range(5):
    print(f"Step {i}")
```

The **Web Crawler** connector is unique — it runs automatically in Phase 1.5 *before* the model call, fetching live web context to inject into the prompt.

---

## Workspace System

Workspaces bind conversations and memory to a local folder.

```
<your-project-folder>/
└── .llm-router/
    └── memory.md        ← free-form Markdown context (always injected)
```

The **Workspace page** (Ctrl+Shift+W) lets you:
- Create workspaces from any local folder
- Edit workspace memory (saved as Markdown)
- Upload and manage files in the **Files Memory** section
- Set a workspace as **Active** — memory and files then inject into every chat request

Workspaces can also be **mapped to proxy endpoints** — the entire workspace context (memory + enabled files) is automatically prepended to every proxied request for that endpoint.

### Attaching files in chat

Click the **📎** attach button in the composer (only active when a workspace is set) to upload new files, toggle files on/off, and see a count badge of currently-enabled files.

---

## Web Crawler RAG

**Pipeline when triggered:**

```
User message  ──►  Phase 1.5: decideConnectors()
                      Time-sensitive / search-verb / URL detected?
                      ↓ yes (and Data Crawler enabled)
                   Search API  →  up to 50 URLs (~5 paginated calls, 10/page)
                      ↓
                   Fetch each URL  (concurrency ≤ 8, per-request timeout)
                   Classify:  ok | js_required | blocked | timeout | non_html
                      ↓
                   Batch summarise  (groups of 10, bounded by token budget)
                      ↓
                   Inject → "## Retrieved Web Context" in systemPrompt
                   Persist → "## Web Crawl (ISO timestamp)" in workspace memory
                      ↓
                   Phase 2  →  model sees question + web context
```

**Security:** private/loopback IPs and non-http(s) schemes are blocked before any fetch (SSRF guard).

---

## Token Usage & Cost Tracking

The **Token usage** page (Ctrl+Shift+T) shows:
- Month-to-date total spend with a visual quota bar
- Average cost per request
- Per-model input/output token breakdown
- Spend vs. budget cap (configurable in Configuration → AI config → Spend & quota)

Cost rates (per 1 M tokens, input and output separately) are stored in the model registry alongside each model definition. Proxy requests are tracked alongside chat requests in the same usage records.

---

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+Shift+C` | Chat |
| `Ctrl+Shift+F` | Configuration |
| `Ctrl+Shift+R` | Route process |
| `Ctrl+Shift+T` | Token usage |
| `Ctrl+Shift+W` | Workspace |
| `Ctrl+Shift+P` | Proxy Monitor |
| `Enter` | Send message |
| `Shift+Enter` | New line in composer |

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Desktop shell | Electron 42 |
| Renderer | React 19 + TypeScript |
| Build tool | Vite 8 |
| Database | `node:sqlite` (Node 22 built-in, synchronous) |
| Proxy server | Node.js built-in `http` module |
| Markdown | Custom parser |
| Code highlighting | highlight.js 11 |
| Diagram rendering | Mermaid 11 |
| Charts | Pure SVG (no external chart library) |
| IPC bridge | Electron `contextBridge` |
| Key storage | `safeStorage` (Windows DPAPI) |
| Packaging | electron-builder → NSIS installer |

---

## Project Structure

```
├── electron/                     Main process (Node.js)
│   ├── main.ts                   App entry, all IPC handlers
│   ├── preload.ts                contextBridge API surface
│   ├── db.ts                     SQLite schema, migrations (v1–v6), CRUD
│   ├── summarize.ts              Shared one-shot LLM call (IPC + crawler)
│   ├── providers/
│   │   ├── base.ts               SSE utilities, stream lifecycle
│   │   ├── claude.ts             Anthropic Messages API
│   │   ├── openai.ts             OpenAI Chat Completions (+ base URL param)
│   │   ├── kimi.ts               Moonshot AI (wraps openai.ts)
│   │   └── ollama.ts             Ollama local (wraps openai.ts)
│   ├── proxy/                    ← AI Proxy Gateway
│   │   ├── server.ts             HTTP server, request handler, lifecycle
│   │   ├── session.ts            Composite-key session resolver + TTL
│   │   ├── router.ts             Lightweight routing for proxy requests
│   │   └── dialects/
│   │       ├── types.ts          DialectAdapter interface
│   │       ├── openai.ts         OpenAI /v1/chat/completions adapter
│   │       ├── anthropic.ts      Anthropic /v1/messages adapter
│   │       ├── ollama.ts         Ollama /api/chat NDJSON adapter
│   │       └── kimi.ts           Kimi adapter (re-exports OpenAI)
│   └── connectors/
│       ├── index.ts              Enable gate + approval dialog + dispatch
│       ├── file.ts               File system (read/write/list)
│       ├── powershell.ts         PowerShell execution
│       ├── bash.ts               Bash/WSL execution
│       ├── html.ts               Sandboxed HTML preview
│       ├── python.ts             Python script execution
│       └── webcrawler.ts         Search → fetch → error classify → summarise
│
├── src/                          Renderer (React)
│   ├── lib/
│   │   ├── router.ts             classify() · evaluateRules() · decideConnectors()
│   │   ├── models.ts             Built-in model seeds + runtime registry cache
│   │   └── types.ts              All shared TypeScript interfaces (incl. proxy types)
│   ├── components/
│   │   ├── Chat/                 ChatView · MDText · MermaidDiagram · ModelTag
│   │   ├── Config/               ConfigView · GeneralTab · AiConfigTab · ProxyTab
│   │   │                         ModelForm · ClassifierModal · RulesModal
│   │   ├── ProxyMonitor/         ProxyMonitorView (live feed + analytics + detail modal)
│   │   ├── RouteViz/             RouteVizView (pipeline / decision / timeline)
│   │   ├── Tokens/               TokensView
│   │   ├── Workspace/            WorkspaceView
│   │   └── Shell/                Shell (nav + window chrome)
│   └── styles/                   app.css · chat.css · config.css · routeviz.css
│                                  tokens.css · workspace.css · proxy.css
│
├── docs/
│   ├── PRD002.md                 Workspace-Based Memory System
│   ├── PRD003.md                 Dynamic Model Registry & Standard Connectors
│   ├── PRD004.md                 Connector-Decision Rule Engine & Web-Crawler RAG
│   ├── PRD005.md                 Local Proxy AI Gateway & Proxy Monitor
│   └── SRS.md                    Base Software Requirements Specification
│
└── public/                       Static assets
```

---

## Build & Release

```bash
# Development (hot reload)
npm run dev

# Production build → release/ (NSIS installer)
npm run build

# Renderer only
npm run build:renderer

# Preview built renderer at localhost:4173
npm run preview
```

The output installer is at `release/AI Router Setup <version>.exe`.

---

## Development

### Adding a new LLM provider

1. Implement `electron/providers/<name>.ts` — export `async function stream<Name>(apiKey, req, onChunk)`. See `kimi.ts` for the minimal pattern (wraps `openai.ts` with a custom base URL).
2. Add the provider to the dispatch maps in `electron/main.ts` (`stream-chat`, `summarize-text`, `classify-route`).
3. Add seed models to `MODEL_SEEDS_SQL` in `electron/db.ts` and `MODEL_SEEDS` in `src/lib/models.ts`.
4. Add the company entry to `COMPANY_CATALOG` in `src/components/Config/ModelForm.tsx`.
5. Add a `--m-<name>` CSS color variable in `src/styles/app.css`.
6. Add the provider to the proxy dispatch block in `electron/proxy/server.ts`.

### Adding a new proxy dialect

1. Create `electron/proxy/dialects/<name>.ts` — implement the `DialectAdapter` interface (`parseRequest`, `streamHeaders`, `formatToken`, `formatDone`, `formatError`).
2. Add the dialect to `getDialect()` in `electron/proxy/server.ts`.
3. Add default port and label to `DIALECT_DEFAULTS` in `src/components/Config/ProxyTab.tsx`.
4. Extend the `ProxyDialect` union type in `src/lib/types.ts`.

### Adding a routing rule condition field

1. Extend `RuleField` in `src/lib/types.ts`.
2. Add matching logic to `matchesCondition()` in `src/lib/router.ts`.
3. Add the field to `FIELD_META` in `src/components/Config/RulesModal.tsx`.
4. Mirror the logic in `evalCondition()` in `electron/proxy/router.ts` so proxy requests benefit from the same rule.

### Database migrations

Migrations are sequential in `electron/db.ts`. Add a new version block:

```typescript
const vN = db.prepare('SELECT version FROM schema_version WHERE version = N').get();
if (!vN) {
  db.exec(`
    -- DDL statements
    INSERT OR IGNORE INTO schema_version (version, description)
      VALUES (N, 'short description');
  `);
}
```

Current schema version: **v6** (proxy_endpoints, proxy_sessions, proxy_request_log).

---

## Author

**Ginanjar M. A.** — [ginanjar.m.a@gmail.com](mailto:ginanjar.m.a@gmail.com)

---

*Built with Electron, React, TypeScript, and a healthy obsession with routing the right question to the right model.*
