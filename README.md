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
- **Routing inspector** panel showing Phase 1 decision (category, signals, ranked models with confidence bars) and Phase 2 execution — only shows models that are active and have a configured key
- **Conversation history** with sidebar, rename, and delete
- **Workspace file attach button** — gray/disabled when no workspace is active; accent blue with a file-count badge when a workspace is set; opens a panel to upload and toggle files

### 🗺️ Route Process Visualisation
Three visualisation modes for watching Phase 1 + Phase 2 in action:
- **Pipeline** — animated node graph (Ingest → Analyse → Score → Connector check → Dispatch → Respond)
- **Decision tree** — SVG arc diagram showing model confidence scores
- **Timeline** — millisecond-level event log with per-phase latencies

### 🗂️ Workspace System
- Folder-based workspaces with **persistent memory** (stored as `<workspace>/.llm-router/memory.md`)
- **Files Memory** — upload `.md`, `.txt`, or `.csv` files (max 25 MB each); CSV files are automatically converted to Markdown tables
- Toggle individual files on/off to include or exclude them from every AI request
- View file content in a full-screen modal viewer
- All active workspace memory and enabled files are prepended to `systemPrompt` before every request

### 🌐 Web Crawler RAG
- **Connector-decision block** (Phase 1.5) detects when a message needs live web data (time-sensitive terms, explicit search verbs, URLs)
- Queries a configurable **search API** (Brave, Bing, Google PSE, or SerpAPI) for up to 50 URLs (~5 paginated calls)
- Fetches each page with bounded concurrency and SSRF protection
- Classifies crawl errors (`js_required`, `blocked`, `timeout`, `non_html`) — skips them gracefully, never blocks the chat
- **Batch summarises** in groups of 10 using the routed model, bounded by a configurable **token budget** (*summarizeparam*)
- Injects the summary as `## Retrieved Web Context` into the prompt and persists it to workspace memory
- Visible as a "Connector check" stage on the Route process page

### ⚙️ Configuration
- **API Connections** — per-provider API key management with test-connection validation; Ollama uses an endpoint URL (default: `http://localhost:11434`)
- **Model Registry** — add, edit, and delete custom models with full metadata (pricing per 1M tokens, context window, tier, strengths, speed/quality/cost ratings 1–5)
- **Routing Strategy** — engine picker with live "Configure →" editors for both the classifier model and the rule set
- **Data Crawler** — enable/disable, provider selection, search API key, and crawl summary token budget
- **Standard Connectors** — granular per-connector toggles with platform labels and risk descriptions

### 🔌 Standard Connectors
Opt-in code execution capabilities for routed models — all **disabled by default**, destructive operations require per-call approval:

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
┌──────────────────────────────────────────────────────────────────┐
│  Renderer  (React 19 + TypeScript)                                │
│                                                                    │
│  ChatView                                                          │
│    Phase 1:   classify()  /  evaluateRules()  /  classifyRoute()  │
│    Phase 1.5: decideConnectors() ──► webcrawler (if enabled)      │
│    Phase 2:   streamChat() IPC ──► provider dispatch              │
│                                                                    │
│  Pages: Chat · Workspace · Route process · Token usage · Config   │
└──────────────────────────┬───────────────────────────────────────┘
                           │  contextBridge  (IPC)
┌──────────────────────────▼───────────────────────────────────────┐
│  Main process  (Electron / Node.js)                               │
│                                                                    │
│  providers/   claude · openai · kimi · ollama                     │
│  connectors/  file · powershell · bash · html · python            │
│               webcrawler  (search → fetch → summarise)            │
│  summarize.ts  shared one-shot summarisation (IPC + crawler)      │
│                                                                    │
│  db.ts  node:sqlite                                                │
│    conversations · messages · usage_records · api_keys            │
│    settings · models · workspaces · workspace_files               │
│    connector_audit                                                 │
└──────────────────────────────────────────────────────────────────┘
```

### Two-Phase Flow

| Phase | Name | What happens |
|-------|------|-------------|
| **1** | Decide | Intent classified → models scored → routing decision produced |
| **1.5** | Connector check | Detects need for live web data; runs crawler pipeline if enabled |
| **2** | Serve | Selected provider called via SSE; tokens forwarded to renderer in real time |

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

### Attaching files in chat

Click the **📎** attach button in the composer (only active when a workspace is set) to:
- Upload new files directly from chat
- Toggle files on/off per request
- See a count badge of currently-enabled files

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

**Security:** private/loopback IPs and non-http(s) schemes are blocked before any fetch (SSRF guard). Retrieved content is labelled as untrusted external material in the system prompt.

---

## Token Usage & Cost Tracking

The **Token usage** page (Ctrl+Shift+T) shows:
- Month-to-date total spend with a visual quota bar
- Average cost per request
- Per-model input/output token breakdown
- Spend vs. budget cap (configurable in Configuration → AI config → Spend & quota)

Cost rates (per 1 M tokens, input and output separately) are stored in the model registry alongside each model definition.

---

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+Shift+C` | Chat |
| `Ctrl+Shift+F` | Configuration |
| `Ctrl+Shift+R` | Route process |
| `Ctrl+Shift+T` | Token usage |
| `Ctrl+Shift+W` | Workspace |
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
| Markdown | Custom parser |
| Code highlighting | highlight.js 11 |
| Diagram rendering | Mermaid 11 |
| IPC bridge | Electron `contextBridge` |
| Key storage | `safeStorage` (Windows DPAPI) |
| Packaging | electron-builder → NSIS installer |

---

## Project Structure

```
├── electron/                     Main process (Node.js)
│   ├── main.ts                   App entry, all IPC handlers
│   ├── preload.ts                contextBridge API surface
│   ├── db.ts                     SQLite schema, migrations, CRUD
│   ├── summarize.ts              Shared one-shot LLM call (IPC + crawler)
│   ├── providers/
│   │   ├── base.ts               SSE utilities, stream lifecycle
│   │   ├── claude.ts             Anthropic Messages API
│   │   ├── openai.ts             OpenAI Chat Completions (+ base URL param)
│   │   ├── kimi.ts               Moonshot AI (wraps openai.ts)
│   │   └── ollama.ts             Ollama local (wraps openai.ts)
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
│   │   └── types.ts              All shared TypeScript interfaces
│   ├── components/
│   │   ├── Chat/                 ChatView · MDText · MermaidDiagram · ModelTag
│   │   ├── Config/               ConfigView · GeneralTab · AiConfigTab
│   │   │                         ModelForm · ClassifierModal · RulesModal
│   │   ├── RouteViz/             RouteVizView (pipeline / decision / timeline)
│   │   ├── Tokens/               TokensView
│   │   ├── Workspace/            WorkspaceView
│   │   └── Shell/                Shell (nav + window chrome)
│   └── styles/                   app.css · chat.css · config.css · routeviz.css
│                                  tokens.css · workspace.css
│
├── docs/
│   ├── PRD002.md                 Workspace-Based Memory System
│   ├── PRD003.md                 Dynamic Model Registry & Standard Connectors
│   ├── PRD004.md                 Connector-Decision Rule Engine & Web-Crawler RAG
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

### Adding a routing rule condition field

1. Extend `RuleField` in `src/lib/types.ts`.
2. Add matching logic to `matchesCondition()` in `src/lib/router.ts`.
3. Add the field to `FIELD_META` in `src/components/Config/RulesModal.tsx`.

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

---

## Author

**Ginanjar M. A.** — [ginanjar.m.a@gmail.com](mailto:ginanjar.m.a@gmail.com)

---

*Built with Electron, React, TypeScript, and a healthy obsession with routing the right question to the right model.*
