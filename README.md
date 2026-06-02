# AI Router — Multi-LLM Smart Routing Desktop Assistant

> **Route every message to the best AI model automatically — and give it real tools.** AI Router is a Windows desktop application that intelligently dispatches your prompts across Claude, OpenAI GPT, Kimi, and local Ollama models, then lets those models invoke external tools through the **Model Context Protocol (MCP)** — all while streaming every token in real time.

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Architecture](#architecture)
- [Built-in Models](#built-in-models)
- [Getting Started](#getting-started)
- [Configuration](#configuration)
- [Routing Engine](#routing-engine)
- [MCP — Model Context Protocol](#mcp--model-context-protocol)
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

With **Model Context Protocol (MCP)** support, you can connect external tool servers (Windows automation, file systems, web browsers, databases, and more). The router automatically selects which MCP servers are relevant for each message, passes their tool definitions to the model, and orchestrates a full **tool-call loop** — the model invokes tools, gets results, and continues responding, all streamed live in the chat.

With the **AI Proxy Gateway**, any external tool, IDE extension, or automation script can connect to `localhost:{port}` using a standard API format (OpenAI, Anthropic, Ollama, or Kimi dialect) and benefit from the same intelligent routing, session history, and cost tracking — without touching a line of integration code.

All API keys, settings, conversations, and workspace data are stored **locally** in SQLite and the Windows Credential Store. Nothing leaves your machine except the API calls themselves.

---

## Features

### 🤖 Intelligent Multi-Model Routing
- **Three routing engines:** heuristic classifier, rule-based (custom rules), and hybrid (rules + LLM classifier fallback)
- **LLM-based classifier:** designate any enabled model to read each prompt and decide the best routing target — configure directly in **Configuration → General → Classifier Model**
- **Custom rule builder:** create priority-ordered rules with conditions (task category, message length, code/URL detection, model tier, speed/quality/cost scores)
- **AI-generate rules:** describe routing preferences in plain language; a selected model generates the rule set for you
- **Fallback chain:** define an ordered list of fallback models if the primary fails or rate-limits
- **Manual override:** pin any conversation to a specific model

### 💬 Chat Interface
- Real-time **SSE streaming** from all providers — tokens appear as they arrive
- **MCP tool-call loop visible in chat** — each tool invocation shows as `🔧 Calling ToolName via ServerName…` inline in the streaming bubble; subsequent model text continues immediately after
- **Markdown rendering** with syntax-highlighted code blocks (highlight.js, GitHub theme, dark-mode token overrides)
- **Mermaid diagram rendering** — fenced ` ```mermaid ``` ` blocks render as live SVG diagrams with zoom/pan
- **Routing inspector** panel showing Phase 1 decision (category, signals, ranked models with confidence bars) and Phase 2 execution
- **Conversation history** with sidebar, rename, and delete — proxy sessions appear here automatically with a proxy badge
- **Workspace file attach button** — opens a panel to upload and toggle files per request
- **MCP ⚡ button** — always visible in the composer; turns blue when ≥1 MCP server is active, with a badge showing the count

### 🔌 MCP — Model Context Protocol *(new)*
- **MCP server registry** — add, edit, and test MCP servers (stdio local process or HTTP/SSE remote)
- **Animated topology diagram** showing live connection status for all registered servers
- **Tool discovery** — after connecting, the app calls `tools/list` and caches tool names, descriptions, and schemas
- **Auto-selection** — `decideMcp()` scores each enabled server for relevance to the current message (tool-name and keyword matching); relevant servers are offered to the model
- **Per-conversation overrides** — the ⚡ popover in the chat composer lets you toggle servers on/off for the current conversation only
- **Per-workspace persistence** — default server enablement is saved per workspace in SQLite
- **Full tool-call loop** (up to 8 iterations per message):
  1. Tool definitions sent to the model in native format (Anthropic `tool_use` / OpenAI `function_calls`)
  2. Model emits a tool call → app executes via MCP → result returned
  3. Results injected back into the conversation → model continues
  4. Loop repeats until final answer or iteration cap
- **Export / Import** — backup and share your MCP server registry as JSON (secrets redacted by default)
- **Security** — stdio servers require explicit approval on first enable; secrets never logged or exported by default

### 🔀 AI Proxy Gateway
- Embed a local HTTP server that speaks standard LLM API formats — no code changes in your tools
- **Four dialects:** OpenAI (`/v1/chat/completions`), Anthropic (`/v1/messages`), Ollama (`/api/chat`), Kimi (`/v1/chat/completions`)
- Every incoming request is routed through the same RouterEngine that powers the chat UI
- Sessions tracked with composite key (`endpoint + source IP + optional X-Session-ID`); **full conversation history injected** into each subsequent request in the same session
- Optional **bearer token** authentication per endpoint (SHA-256 hash; raw token shown once, never stored)
- **Workspace mapping** per endpoint — injects workspace memory and files into every proxied request
- Configurable **session TTL** (5–480 minutes)

### 📡 Proxy Monitor
- **Live Feed** tab — real-time animated event cards: `Received → Routing → Streaming → Done`, with provider badge, routing reason, token count, latency, cost; click for full detail modal
- Live feed cap raised to 100 events; notice shown when truncating
- **Analytics** tab — monthly cost by provider (stacked bar), request split donut, token volume by model, date-range + provider filters; shows loading state while fetching

### 🗺️ Route Process Visualisation
Three visualisation modes with the new **MCP select** stage inserted between Connector check and Dispatch:
- **Pipeline** — animated node graph (Ingest → Analyse → Score → Connector check → **MCP select** → Dispatch → Respond)
- **Decision tree** — SVG arc diagram showing model confidence scores
- **Timeline** — millisecond-level event log with per-phase latencies

### 🗂️ Workspace System
- Folder-based workspaces with **persistent memory** (`<workspace>/.llm-router/memory.md`)
- **Files Memory** — upload `.md`, `.txt`, or `.csv` files; CSV auto-converted to Markdown tables; toggle on/off per file
- **MCP toggle list** — right pane of the workspace page shows all registered MCP servers with per-workspace on/off toggles and live status dots
- Workspace context (memory + files) injected into every chat and proxy request

### 🌐 Web Crawler RAG
- Phase 1.5 connector detects time-sensitive queries; fetches up to 50 URLs from configurable search APIs (Brave, Bing, Google PSE, SerpAPI); injects summarised context into the prompt

### ⚙️ Configuration
- **General** — connector toggles, **Classifier Model** dropdown (choose which LLM routes messages), Data Crawler settings, **MCP Integration** master switch
- **AI config** — API keys, model registry, routing strategy, fallback chain, spend & quota
- **AI Proxy** — global toggle, endpoint CRUD with full form (dialect, port, workspace, auth, TTL)
- **MCP** — server registry table (matching model registry style), topology diagram, export/import

### 🔌 Standard Connectors
Opt-in code execution — all disabled by default:

| Connector | Capability |
|-----------|-----------|
| File access | Read / write / list files, scoped to active workspace |
| PowerShell | Execute PowerShell commands (Windows) |
| Bash / WSL | Execute Bash commands via WSL or Git Bash |
| HTML preview | Render HTML in a sandboxed window (no network access) |
| Python | Execute Python scripts locally |
| Web Crawler | Search + fetch + summarise web pages (read-only) |

### 📊 Token Usage Dashboard
- Month-to-date spend with quota bar, per-model breakdown, KPI cards
- Tracks both chat and proxy request usage

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│  Renderer  (React 19 + TypeScript)                                    │
│                                                                        │
│  ChatView                                                              │
│    Phase 1:   classify()  /  evaluateRules()  /  classifyRoute()      │
│    Phase 1.5: decideConnectors() ──► webcrawler (if enabled)          │
│    Phase 1.6: decideMcp()        ──► select relevant MCP servers      │
│    Phase 2:   streamChat() IPC ──► provider dispatch + tool-call loop │
│                                                                        │
│  Pages: Chat · Workspace · Route process · Token usage ·              │
│         Proxy Monitor · Configuration (General / AI config /          │
│         AI Proxy / MCP)                                                │
└──────────────────────────┬─────────────────────────────────────────┘
                           │  contextBridge  (IPC)
┌──────────────────────────▼─────────────────────────────────────────┐
│  Main process  (Electron / Node.js)                                  │
│                                                                       │
│  providers/   claude · openai · kimi · ollama                        │
│               (tool definitions + tool_use/tool_calls detection)     │
│  mcp/         manager.ts · transport.stdio.ts · transport.http.ts    │
│               (connection pool, initialize handshake, callTool)      │
│  connectors/  file · powershell · bash · html · python · webcrawler  │
│  proxy/       server.ts · session.ts · router.ts                     │
│               dialects/  openai · anthropic · ollama · kimi          │
│  summarize.ts  shared one-shot summarisation                         │
│                                                                       │
│  db.ts  node:sqlite  (schema v7)                                      │
│    conversations · messages · usage_records · api_keys               │
│    settings · models · workspaces · workspace_files                  │
│    connector_audit                                                    │
│    proxy_endpoints · proxy_sessions · proxy_request_log              │
│    mcp_servers · workspace_mcp_state    ← new in v7                  │
└──────────────────────────────────────────────────────────────────────┘
         ▲                              ▲
         │  HTTP  127.0.0.1:{port}      │  stdio / HTTP+SSE
┌────────┴──────────────────┐   ┌──────┴──────────────────────────────┐
│  External API clients      │   │  MCP Servers                        │
│  LangChain · IDEs · curl   │   │  Windows MCP · filesystem · browser │
│  OpenAI / Anthropic /      │   │  databases · custom tools           │
│  Ollama / Kimi format      │   └─────────────────────────────────────┘
└───────────────────────────┘
```

### Three-Phase Flow

| Phase | Name | What happens |
|-------|------|-------------|
| **1** | Decide | Intent classified → models scored → routing decision |
| **1.5** | Connector check | Detects need for live web data; runs crawler if enabled |
| **1.6** | MCP select | `decideMcp()` scores enabled servers; selects relevant ones |
| **2** | Serve | Provider called with tool definitions; tool-call loop runs; tokens streamed |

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

Custom models can be added in **Configuration → AI config → Model registry**.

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
| Ollama | No key needed — enter the endpoint URL (`http://localhost:11434`) |

Keys are stored encrypted via `safeStorage` (Windows DPAPI). Never logged or transmitted to any third party.

### Routing Strategy & Classifier Model

Three decision engines available in **Configuration → AI config → Routing Strategy**:

| Engine | Description |
|--------|-------------|
| **Classifier model** | A selected model reads each prompt and picks the best routing target |
| **Rule-based** | Priority-ordered rules with AND-logic conditions |
| **Rules + classifier fallback** | Rules fire first; classifier handles unmatched prompts |

**To change the classifier model:** go to **Configuration → General → AI Routing — Classifier Model** and select from the dropdown. This setting takes effect immediately.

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

### Custom Rules

| Field | Description | Operators |
|-------|-------------|-----------|
| `category` | Detected task category | `eq`, `neq`, `contains` |
| `messageLength` | Character count | `gt`, `gte`, `lt`, `lte` |
| `hasCode` | Contains code keywords | `eq` (`true`/`false`) |
| `hasUrl` | Contains a URL | `eq` (`true`/`false`) |
| `tier` | Target model's tier | `eq`, `neq` |
| `speed` | Speed score 1–5 | all numeric |
| `quality` | Quality score 1–5 | all numeric |
| `cost` | Cost-efficiency 1–5 | all numeric |

---

## MCP — Model Context Protocol

MCP lets models use external tools — file systems, Windows automation, browsers, databases, custom APIs — through a standardised protocol.

### Registering an MCP server

1. Open **Configuration → MCP**
2. Click **+ Add Server** and fill in:
   - **Name** — a label for this server
   - **Transport** — `stdio` (local process) or `HTTP / SSE` (remote URL)
   - For stdio: **Command** (e.g. `npx @modelcontextprotocol/server-filesystem`) and **Args**
   - For HTTP: **URL** and optional **Auth Header**
   - **Enable globally** — whether this server is available by default
3. Save — the app connects immediately, runs `initialize`, and discovers tools
4. The **topology diagram** shows live connection status (🟢 connected / 🟡 connecting / 🔴 error)

### Enabling MCP globally

In **Configuration → General → MCP Integration**, toggle **Enable MCP** to ON.

### Using MCP in chat

1. Ensure the MCP server is connected (green status in Config → MCP)
2. Ensure MCP is enabled globally (Config → General)
3. Click **⚡** in the chat composer — the button turns blue when servers are active
4. The popover shows all registered servers with per-conversation toggles
5. Send your message — the model receives tool definitions and can invoke them

**Example prompts with Windows MCP:**
```
Open Notepad
Open Notepad and type "Hello World"
Take a screenshot
Click on the Start button
```

**What you'll see in chat:**
```
I'll open Notepad for you.

🔧 Calling App via Windows MCP…

🔧 Calling Wait via Windows MCP…

Notepad is now open. Would you like me to type something in it?
```

### Tool-call loop

For each message where MCP servers are active:
1. Tool definitions are sent to the model in native format (Anthropic `tool_use` / OpenAI `function_calls`)
2. If the model emits a tool call, the app executes it via the MCP server
3. The result is fed back to the model (tool results capped at 6 000 chars to avoid token overflow)
4. The model continues generating; loop repeats up to **8 iterations**

All iterations stream progressively into the same chat bubble — you see the model's thinking, each tool call, and the final answer as they happen.

### Export / Import

- **Export** — saves the registry as `mcp-registry.json` via a native save dialog; secrets (`authHeader`, `env`) are redacted by default
- **Import** — opens a file picker; adds only servers not already present by name (merge, non-destructive); reports "Added X · Skipped Y"

### Per-workspace MCP state

The **Workspace** page shows an MCP toggle list alongside the file memory section. Toggles are saved per workspace and applied as defaults when opening a chat in that workspace.

---

## AI Proxy Gateway

Turns AI Router into a local LLM API server — any client that speaks OpenAI / Anthropic / Ollama / Kimi format can connect.

### How it works

```
External client  ──►  127.0.0.1:{port}
                            │
                    DialectAdapter.parseRequest()
                            │
                    SessionManager → resolve / create session
                            │    (inject prior conversation turns)
                            │
                    WorkspaceService → inject memory + files
                            │
                    RouterEngine.route() → select best model
                            │
                    Provider.stream() → SSE / NDJSON response
                            │
                  DialectAdapter.serialize() ──► client
```

The `model` field in incoming requests is **intentionally ignored** — routing is always content-based.

### Enabling the proxy

1. Open **Configuration → AI Proxy**
2. Toggle **Enable AI Proxy** → ON
3. Click **+ Add Endpoint** and configure dialect, port, workspace mapping, session TTL, and optional bearer token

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

# Ollama dialect
curl.exe --globoff http://127.0.0.1:11434/api/chat `
  -H "Content-Type: application/json" `
  -d '{"model":"any","messages":[{"role":"user","content":"Hello"}],"stream":false}'

# OpenAI dialect with bearer token
curl.exe --globoff http://127.0.0.1:8080/v1/chat/completions `
  -H "Content-Type: application/json" `
  -H "Authorization: Bearer <your-token>" `
  -d '{"messages":[{"role":"user","content":"Explain async/await"}]}'
```

### SDK integration

```python
# Python — LangChain
from langchain_openai import ChatOpenAI
llm = ChatOpenAI(base_url="http://127.0.0.1:8080/v1", api_key="your-token", model="any")
response = llm.invoke("Explain the OSI model")
```

```typescript
// TypeScript — openai SDK
import OpenAI from "openai";
const client = new OpenAI({ baseURL: "http://127.0.0.1:8080/v1", apiKey: "your-token" });
const stream = await client.chat.completions.create({
  model: "any",
  messages: [{ role: "user", content: "Write a React component" }],
  stream: true,
});
```

---

## Proxy Monitor

Open via the **Proxy Monitor** nav item or **Ctrl+Shift+P**.

### Live Feed

- Last 100 proxy requests as animated event cards: **Received → Routing → Streaming → Done**
- Click any card for a detail modal: dialect, source, session, routing decision, token metrics, cost, error
- Feed persists across navigation; detail modal auto-updates for in-flight requests
- Notice shown when the 100-event cap is reached

### Analytics

- Monthly Cost by Provider (stacked bar), Request Split (donut), Token Volume by model
- KPI cards: total cost, requests, tokens for the selected period
- Filters: This Month / 3 Months / 6 Months, per-provider checkboxes

---

## Connectors

Connectors give routed models access to local resources. When a model outputs a supported code block, a **▶ Run** button appears — destructive actions show an approval dialog first.

The **Web Crawler** connector runs automatically in Phase 1.5, fetching live web context before the model call.

---

## Workspace System

```
<your-project-folder>/
└── .llm-router/
    └── memory.md        ← injected as system prompt into every request
```

The **Workspace page** (Ctrl+Shift+W) lets you:
- Create workspaces from any local folder
- Edit workspace memory
- Upload and manage files in the Files Memory section
- Toggle MCP servers on/off for this workspace
- Set a workspace as **Active**

Workspaces can be **mapped to proxy endpoints** — memory, files, and workspace MCP state all apply.

---

## Web Crawler RAG

```
Message  ──►  decideConnectors()  ──►  Search API (up to 50 URLs)
                                              ↓
                                        Fetch + classify
                                              ↓
                                        Batch summarise
                                              ↓
                                   Inject → systemPrompt
                                   Persist → workspace memory
```

**Security:** private/loopback IPs and non-http(s) schemes are blocked (SSRF guard).

---

## Token Usage & Cost Tracking

The **Token usage** page (Ctrl+Shift+T) shows:
- Month-to-date spend with visual quota bar
- Per-model input/output token breakdown
- KPI cards: total spend, average cost, top model
- Cost rates are stored per-model in the registry; proxy requests tracked alongside chat requests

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
| MCP client | `@modelcontextprotocol/sdk` v1.29 |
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
│   ├── main.ts                   App entry, IPC handlers, tool-call loop orchestrator
│   ├── preload.ts                contextBridge API surface
│   ├── db.ts                     SQLite schema, migrations (v1–v7), CRUD
│   ├── summarize.ts              Shared one-shot LLM call
│   ├── providers/
│   │   ├── base.ts               SSE utilities, stream lifecycle, ToolCallChunk type
│   │   ├── claude.ts             Anthropic Messages API + tool_use detection
│   │   ├── openai.ts             OpenAI Chat Completions + tool_calls detection
│   │   ├── kimi.ts               Moonshot AI (wraps openai.ts)
│   │   └── ollama.ts             Ollama local (wraps openai.ts)
│   ├── mcp/                      ← MCP client runtime (new)
│   │   ├── manager.ts            Connection pool, initialize, callTool, status events
│   │   ├── transport.stdio.ts    StdioClientTransport factory
│   │   └── transport.http.ts     SSEClientTransport factory
│   ├── proxy/                    AI Proxy Gateway
│   │   ├── server.ts             HTTP server, request handler, session history injection
│   │   ├── session.ts            Composite-key session resolver + TTL
│   │   ├── router.ts             Routing for proxy requests
│   │   └── dialects/
│   │       ├── types.ts          DialectAdapter interface
│   │       ├── openai.ts         OpenAI adapter
│   │       ├── anthropic.ts      Anthropic adapter
│   │       ├── ollama.ts         Ollama NDJSON adapter
│   │       └── kimi.ts           Kimi adapter (re-exports OpenAI)
│   └── connectors/
│       ├── index.ts              Enable gate + approval dialog + dispatch
│       ├── file.ts               File system
│       ├── powershell.ts         PowerShell execution
│       ├── bash.ts               Bash/WSL execution
│       ├── html.ts               Sandboxed HTML preview
│       ├── python.ts             Python script execution
│       └── webcrawler.ts         Search → fetch → summarise
│
├── src/                          Renderer (React)
│   ├── lib/
│   │   ├── router.ts             classify() · evaluateRules() · decideConnectors()
│   │   ├── mcp.ts                decideMcp() · McpContext              ← new
│   │   ├── models.ts             Built-in model seeds + registry cache
│   │   └── types.ts              All shared TypeScript interfaces
│   ├── components/
│   │   ├── Chat/                 ChatView (tool-call loop UI) · MDText · MermaidDiagram
│   │   ├── Config/               ConfigView · GeneralTab · AiConfigTab · ProxyTab
│   │   │                         McpTab · McpModal · McpTopology       ← new
│   │   │                         ModelForm · ClassifierModal · RulesModal
│   │   ├── ProxyMonitor/         ProxyMonitorView (live feed + analytics)
│   │   ├── RouteViz/             RouteVizView (pipeline + MCP select node)
│   │   ├── Tokens/               TokensView
│   │   ├── Workspace/            WorkspaceView (files + MCP toggle list)
│   │   └── Shell/                Shell (nav + window chrome)
│   └── styles/                   app.css · chat.css · config.css · routeviz.css
│                                  tokens.css · workspace.css · proxy.css
│
├── docs/
│   ├── PRD002.md                 Workspace-Based Memory System
│   ├── PRD003.md                 Dynamic Model Registry & Standard Connectors
│   ├── PRD004.md                 Connector-Decision Rule Engine & Web-Crawler RAG
│   ├── PRD005.md                 Local Proxy AI Gateway & Proxy Monitor
│   └── SRS006-MCP.md             MCP Integration Specification             ← new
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

---

## Development

### Adding a new LLM provider

1. Implement `electron/providers/<name>.ts` — export `async function stream<Name>(apiKey, req, onChunk)`. Include tool definitions handling if the provider supports function calling.
2. Add the provider to the dispatch map in `runStreamWithToolLoop()` in `electron/main.ts`.
3. Add seed models to `MODEL_SEEDS_SQL` in `electron/db.ts` and `MODEL_SEEDS` in `src/lib/models.ts`.
4. Add the company to `COMPANY_CATALOG` in `src/components/Config/ModelForm.tsx`.
5. Add a `--m-<name>` CSS color variable in `src/styles/app.css`.
6. Add the provider to the proxy dispatch in `electron/proxy/server.ts`.

### Adding a new MCP transport

1. Implement the transport factory in `electron/mcp/transport.<type>.ts` using the `@modelcontextprotocol/sdk` transport class.
2. Register in `electron/mcp/manager.ts` `connectServer()`.
3. Add the transport type to `McpTransport` in `src/lib/types.ts`.
4. Add transport-specific form fields to `McpModal.tsx`.

### Adding a new proxy dialect

1. Create `electron/proxy/dialects/<name>.ts` — implement `DialectAdapter`.
2. Add to `getDialect()` in `electron/proxy/server.ts`.
3. Add default port and label to `DIALECT_DEFAULTS` in `ProxyTab.tsx`.
4. Extend the `ProxyDialect` union type in `src/lib/types.ts`.

### Database migrations

Migrations are sequential in `electron/db.ts`. Add a new version block:

```typescript
export function runMigrationVN(): void {
  const vN = db.prepare('SELECT version FROM schema_version WHERE version = N').get();
  if (vN) return;
  db.exec(`
    -- DDL statements
    INSERT OR IGNORE INTO schema_version (version, description)
      VALUES (N, 'short description');
  `);
}
```

Call `runMigrationVN()` at the bottom of `initDb()`.

Current schema version: **v7** (`mcp_servers`, `workspace_mcp_state`).

---

## Author

**Ginanjar M. A.** — [ginanjar.m.a@gmail.com](mailto:ginanjar.m.a@gmail.com)

---

*Built with Electron, React, TypeScript, and a healthy obsession with routing the right question to the right model — and now giving that model the right tools to act on the answer.*
