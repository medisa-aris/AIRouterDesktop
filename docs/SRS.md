# Software Requirements Specification (SRS)
## AI Router — Multi-LLM Smart Routing Desktop Assistant

**Document Version:** 1.0  
**Status:** Draft  
**Prepared by:** Senior Software Architect (iSAQB CPSA-A aligned)  
**Date:** 2026-05-30  
**Standard:** iSAQB CPSA-A / ISO/IEC 29148:2018  
**Target Platform:** Windows Desktop (Electron + WinUI 3 Fluent Design)

---

## Table of Contents

1. [Introduction](#1-introduction)
2. [System Overview](#2-system-overview)
3. [Architecture Overview](#3-architecture-overview)
4. [Functional Requirements](#4-functional-requirements)
5. [Non-Functional Requirements](#5-non-functional-requirements)
6. [System Interfaces & API Contracts](#6-system-interfaces--api-contracts)
7. [Data Architecture & Database Design](#7-data-architecture--database-design)
8. [Security Architecture](#8-security-architecture)
9. [Deployment Architecture](#9-deployment-architecture)
10. [Risks & Mitigation](#10-risks--mitigation)
11. [Entity Relationship Diagram](#11-entity-relationship-diagram)
12. [Appendix](#12-appendix)

---

## 1. Introduction

### 1.1 Purpose

This Software Requirements Specification defines the complete functional and non-functional requirements for the **AI Router** desktop application. It serves as the authoritative implementation guide for developers, architects, and QA engineers. The document covers both the currently implemented functionality and the planned enhancements (SQLite migration, model bypass, usage reset, and documentation).

**Intended audience:** Desktop application developers, Electron engineers, QA engineers, product stakeholders.

### 1.2 Scope

**System Name:** AI Router — Multi-LLM Smart Routing Desktop Assistant

**In Scope:**
- Two-phase LLM routing engine (classify intent → dispatch to best model)
- Chat interface with real-time streaming responses
- Route process visualization (animated pipeline / decision tree / timeline)
- Token and cost tracking dashboard with per-model breakdown
- AI Configuration panel (API key management, routing strategy, model registry)
- SQLite-based persistent storage for conversations, usage records, and settings
- Model bypass logic when no API key is configured
- Usage data reset functionality
- Windows desktop packaging (Electron NSIS installer)

**Explicitly Out of Scope:**
- Cloud-hosted backend or multi-user server infrastructure
- Mobile or web deployment
- Real-time collaboration or shared sessions
- Training or fine-tuning of any LLM model
- Billing or payment processing

### 1.3 Definitions & Acronyms

| Term | Definition |
|------|------------|
| SRS | Software Requirements Specification |
| iSAQB | International Software Architecture Qualification Board |
| CPSA-A | Certified Professional for Software Architecture — Advanced Level |
| FR | Functional Requirement |
| NFR | Non-Functional Requirement |
| ADR | Architecture Decision Record |
| ERD | Entity Relationship Diagram |
| LLM | Large Language Model |
| SSE | Server-Sent Events (HTTP streaming protocol) |
| IPC | Inter-Process Communication (Electron main ↔ renderer) |
| Router Engine | Phase 1 component that classifies user intent and selects the best model |
| Provider | An external LLM API (Claude, OpenAI, Kimi) |
| MTD | Month-to-Date |
| NSIS | Nullsoft Scriptable Install System (Windows installer) |
| WAL | Write-Ahead Logging (SQLite durability feature) |

### 1.4 References

- [`CLAUDE.md`](../CLAUDE.md) — Project architecture specification
- [`docs/` design bundle](.) — Claude Design handoff HTML/CSS/JSX prototypes
- [Anthropic Messages API](https://docs.anthropic.com/en/api/messages) — Claude streaming reference
- [OpenAI Chat Completions API](https://platform.openai.com/docs/api-reference/chat) — GPT streaming reference
- [Moonshot AI API](https://platform.moonshot.cn/docs) — Kimi (OpenAI-compatible) reference
- [Electron documentation](https://www.electronjs.org/docs) — Desktop framework reference
- [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) — Synchronous SQLite driver for Node.js

---

## 2. System Overview

### 2.1 System Context

AI Router is a **standalone Windows desktop application** that acts as an intelligent proxy between the user and multiple LLM providers. It runs entirely on the user's machine; no data is sent to any server other than the selected LLM provider API endpoint.

```
┌─────────────────────────────────────────────────────────────────┐
│                    User's Windows Machine                        │
│                                                                  │
│   ┌──────────────────────────────────────────────────────────┐  │
│   │                  AI Router (Electron)                    │  │
│   │                                                          │  │
│   │  ┌─────────────┐   IPC   ┌──────────────────────────┐  │  │
│   │  │  Renderer   │ ◄─────► │     Main Process         │  │  │
│   │  │ (React/TS)  │         │  (Node.js / TypeScript)  │  │  │
│   │  │             │         │                          │  │  │
│   │  │  Chat UI    │         │  Router Engine           │  │  │
│   │  │  Config UI  │         │  Provider Clients        │  │  │
│   │  │  Viz UI     │         │  SQLite (better-sqlite3) │  │  │
│   │  │  Tokens UI  │         │  API Key Store           │  │  │
│   │  └─────────────┘         └──────────────────────────┘  │  │
│   └──────────────────────────────────────────────────────────┘  │
│                         │ HTTPS / SSE                            │
└─────────────────────────┼───────────────────────────────────────┘
                          │
        ┌─────────────────┼──────────────────┐
        ▼                 ▼                  ▼
 ┌─────────────┐  ┌──────────────┐  ┌──────────────┐
 │ Anthropic   │  │   OpenAI     │  │ Moonshot AI  │
 │ Claude API  │  │ ChatGPT API  │  │  Kimi API    │
 └─────────────┘  └──────────────┘  └──────────────┘
```

### 2.2 System Goals

| ID | Goal |
|----|------|
| GOAL-001 | Automatically route each user message to the most appropriate LLM based on intent, cost, speed, and quality signals |
| GOAL-002 | Provide transparent, real-time visibility into routing decisions and their reasoning |
| GOAL-003 | Track token consumption and estimated cost across all providers, persisted in SQLite |
| GOAL-004 | Allow graceful degradation — skip any model for which no API key is configured |
| GOAL-005 | Store all application data (conversations, usage, settings) locally in SQLite |
| GOAL-006 | Deliver a pixel-perfect WinUI 3 / Fluent Design user experience |

### 2.3 Constraints

| Type | Constraint |
|------|------------|
| Platform | Windows 10 1809+ (Windows App SDK requirement for Fluent chrome) |
| Runtime | Electron 32 + Node.js 22 |
| Language | TypeScript (renderer + main process) |
| Database | SQLite via `better-sqlite3` (local file, no network) |
| UI Framework | React 18 + Vite 5 |
| Styling | WinUI 3 / Fluent Design CSS tokens (verbatim from prototype) |
| Network | Outbound HTTPS only; all provider calls from main process |
| Privacy | No telemetry, no analytics, no remote data storage |
| Offline | App UI must be usable offline; API calls fail gracefully when no network |

---

## 3. Architecture Overview

### 3.1 Architectural Style

**Layered Architecture with Process Isolation (Electron Main/Renderer split)**

The application follows a strict two-process model mandated by Electron's security model:

- **Renderer Process** — React SPA, no direct Node.js access, communicates exclusively via `contextBridge` IPC
- **Main Process** — Node.js with full OS access; owns database, API keys, HTTP clients, and business logic
- **Preload Script** — Trusted bridge that exposes a typed `window.llmApi` surface to the renderer

Within the main process, the architecture is **Layered**:
```
Presentation (IPC handlers) → Application (routing logic) → Infrastructure (SQLite, HTTP providers)
```

### 3.2 High-Level Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────┐
│  RENDERER PROCESS (React + TypeScript + Vite)                           │
│                                                                         │
│  ┌─────────┐  ┌──────────┐  ┌─────────────┐  ┌──────────────────────┐ │
│  │ChatView │  │ConfigView│  │RouteVizView │  │   TokensView         │ │
│  └────┬────┘  └────┬─────┘  └──────┬──────┘  └──────────┬───────────┘ │
│       └────────────┴───────────────┴──────────────────────┘           │
│                              │ window.llmApi (contextBridge)           │
└──────────────────────────────┼─────────────────────────────────────────┘
                               │ IPC (ipcRenderer / ipcMain)
┌──────────────────────────────┼─────────────────────────────────────────┐
│  MAIN PROCESS (Node.js + TypeScript)                                    │
│                                                                         │
│  ┌──────────────────────────────────────────────────────────────────┐  │
│  │  IPC Handler Layer (main.ts)                                      │  │
│  │  stream-chat | cancel-stream | get-api-keys | set-api-key        │  │
│  │  get-settings | set-settings | get-usage | reset-usage           │  │
│  └─────────────────────────┬────────────────────────────────────────┘  │
│                             │                                           │
│  ┌────────────────┐   ┌─────▼──────────┐   ┌──────────────────────┐  │
│  │  Router Engine │   │  Provider      │   │  SQLite Database     │  │
│  │  (router.ts)   │   │  Dispatcher    │   │  (better-sqlite3)    │  │
│  │                │   │                │   │                      │  │
│  │  classify()    │   │  claude.ts     │   │  conversations       │  │
│  │  Scoring rules │   │  openai.ts     │   │  messages            │  │
│  │  Bypass logic  │   │  kimi.ts       │   │  usage_records       │  │
│  └────────────────┘   │  (SSE stream)  │   │  settings            │  │
│                        └───────────────┘   │  api_keys            │  │
│                                            └──────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘
```

### 3.3 Component Breakdown

| Component | Technology | Responsibility |
|-----------|-----------|----------------|
| Renderer (Chat) | React 18 + TypeScript | Two-phase routing trace UI, message streaming, routing inspector |
| Renderer (Config) | React 18 + TypeScript | API key input, routing strategy, model registry, usage reset |
| Renderer (RouteViz) | React 18 + TypeScript | Animated pipeline / decision tree / timeline visualization |
| Renderer (Tokens) | React 18 + TypeScript | KPI metrics, distribution chart, per-model throughput cards |
| Shell | React 18 + TypeScript | WinUI 3 window chrome, NavigationView, titlebar controls |
| Router Engine | TypeScript (main) | classify() intent heuristic; selects winning model; bypass check |
| Provider: Claude | TypeScript (main) | Anthropic Messages API SSE streaming |
| Provider: OpenAI | TypeScript (main) | OpenAI Chat Completions SSE streaming |
| Provider: Kimi | TypeScript (main) | Moonshot AI (OpenAI-compatible) SSE streaming |
| SQLite Database | better-sqlite3 | Persistent storage for all app data (replaces electron-store) |
| IPC Bridge | Electron contextBridge | Typed `window.llmApi` surface; preload.ts |
| Main Entry | Electron main.ts | Window lifecycle, IPC registration, provider dispatch |

### 3.4 Architecture Decision Records

#### ADR-001: Electron over WinUI 3 (.NET 8) Native

- **Status:** Accepted
- **Context:** The design prototype was built in React + CSS. A native WinUI 3 implementation would require rebuilding all components from scratch in XAML/C#.
- **Decision:** Use Electron 32 with React renderer, applying the prototype's CSS verbatim.
- **Rationale:** 80% time saving; pixel-perfect Fluent CSS reuse; SSE streaming in Node.js is straightforward; internal tooling — bundle size not critical.
- **Consequences:** ~200 MB installer (Electron runtime overhead); no true MSIX packaging without additional tooling.

#### ADR-002: SQLite over electron-store for Persistence

- **Status:** Accepted
- **Context:** electron-store uses JSON flat files. As conversation history and usage records grow, JSON file I/O becomes slow and lacks query capability (no aggregation, filtering, or indexing).
- **Decision:** Replace electron-store with `better-sqlite3` (synchronous SQLite driver) for all persistent data.
- **Rationale:** SQLite supports: (1) indexed queries for usage aggregation, (2) WAL mode for concurrent reads, (3) transactional writes, (4) straightforward schema migrations, (5) zero-dependency external server. better-sqlite3 is synchronous — ideal for Electron's main process where async I/O adds complexity.
- **Consequences:** Migration from existing electron-store JSON required; synchronous API suits main-process usage but must not block the event loop with heavy queries.

#### ADR-003: Model Bypass When No API Key

- **Status:** Accepted
- **Context:** A user may have keys for only one or two providers. Routing should not attempt to call a provider without a key — it must silently exclude unconfigured models from scoring and routing.
- **Decision:** The router engine checks key availability before scoring; unconfigured models receive a zero score and are excluded from the ranked list. The UI displays a "No key configured" badge rather than an error.
- **Rationale:** Graceful degradation is preferable to runtime errors. Users should not need to configure all three APIs to get value from the application.
- **Consequences:** If all configured models fail or no keys are set, the system must display a clear setup prompt rather than an empty or broken state.

#### ADR-004: Synchronous SQLite in Main Process

- **Status:** Accepted
- **Context:** Electron's main process can run either sync or async I/O. better-sqlite3 is synchronous.
- **Decision:** Use better-sqlite3 synchronous API for all database operations in the main process.
- **Rationale:** Avoids callback/promise nesting in IPC handlers; simpler migration logic; main process is single-threaded so sync I/O doesn't cause concurrency issues. Heavy read queries (usage aggregation) must be bounded and indexed.
- **Consequences:** Long-running queries would block IPC; mitigate with proper indexes and limiting aggregation window.

#### ADR-005: API Keys in SQLite (Encrypted via Electron safeStorage)

- **Status:** Accepted
- **Context:** API keys must be stored securely. SQLite stores them as a column, but the file is readable.
- **Decision:** Encrypt API key values with `electron.safeStorage` (OS-native credential encryption) before writing to SQLite. Store only the ciphertext in the database.
- **Rationale:** OS-native encryption (Keychain / DPAPI / libsecret) is more secure than application-level encryption with a hardcoded key (the previous `encryptionKey: 'llm-router-v1'` approach).
- **Consequences:** Keys are only decryptable on the same machine/user account. Backup of the SQLite file alone is insufficient to recover keys.

---

## 4. Functional Requirements

---

### SRS-FR-001: Two-Phase LLM Routing Engine

- **Source:** Core product concept; CLAUDE.md routing specification
- **Description:** For every user message, the system must execute a two-phase routing pipeline. Phase 1 classifies the message intent and scores all available, configured models. Phase 2 dispatches the request to the highest-scoring model and streams the response.
- **Priority:** Critical
- **Component:** `electron/providers/` + `src/lib/router.ts`
- **Acceptance Criteria:**
  - Given a user message, When the send action is triggered, Then Phase 1 classification completes within 50ms locally (no network call)
  - Given a classified message, When models are scored, Then the ranked list is sorted by composite score (task fit + quality + speed + cost + context)
  - Given a routing decision, When the winning model's API key is not configured, Then the system bypasses that model and selects the next available ranked model (see SRS-FR-007)
  - Given a routing decision, When dispatched to Phase 2, Then the SSE stream begins within the provider's TTFT latency
- **Output Schema:**
  ```json
  {
    "selectedModelId": "claude-sonnet-4.5",
    "category": "Code",
    "catIcon": "code",
    "confidence": 100,
    "reasons": ["strong at code"],
    "signals": {
      "task": "Code",
      "cost": 0.4,
      "speed": 0.3,
      "context": 0.0,
      "quality": 0.9
    },
    "ranked": [
      { "id": "claude-sonnet-4.5", "score": 86, "conf": 100, "reasons": ["strong at code"] },
      { "id": "claude-opus-4.5",   "score": 84, "conf": 98,  "reasons": ["strong at code", "frontier quality"] }
    ]
  }
  ```

---

### SRS-FR-002: Real-Time Streaming Chat Interface

- **Source:** Prototype chat.jsx; CLAUDE.md streaming specification
- **Description:** The chat view must display user messages and stream assistant responses token-by-token. During streaming, a blinking cursor must be shown. The routing trace (Phase 1 → Phase 2) must animate inline before the response begins.
- **Priority:** Critical
- **Component:** `src/components/Chat/ChatView.tsx`
- **Acceptance Criteria:**
  - Given a sent message, When Phase 1 is running, Then the routing trace card appears with a spinner on Step 1, transitioning to Step 2 after classification
  - Given Phase 2 streaming, When tokens arrive via IPC `stream-token`, Then each token is appended to the message bubble without re-rendering the entire message list
  - Given a streaming response, When the stream ends, Then `stream-end` is received, the cursor disappears, and the completed message is committed to SQLite
  - Given a streaming response, When the user clicks Cancel, Then `cancelStream(id)` is called, the SSE connection is aborted, and the partial response is discarded
- **Layout Variants:** `conversation` (centred), `inspector` (with side panel), `compact` (reduced spacing)

---

### SRS-FR-003: Chat Layout — Routing Inspector Side Panel

- **Source:** Prototype chat.jsx (inspector layout)
- **Description:** In `inspector` layout mode, a 312px side panel must display real-time routing signals (cost, speed, context, quality) and the scored model list after each message is sent.
- **Priority:** High
- **Component:** `src/components/Chat/ChatView.tsx` (inspector aside)
- **Acceptance Criteria:**
  - Given `chatLayout = 'inspector'`, When the chat view renders, Then the inspector panel is visible at 312px width
  - Given a routing decision, When the inspector is visible, Then Phase 1 signal bars animate to their computed values within 500ms
  - Given a routing decision, When the model list renders, Then the winning model row has a "routed" badge and an accent-coloured left border

---

### SRS-FR-004: Route Process Visualization

- **Source:** Prototype routeviz.jsx; CLAUDE.md routing visualization
- **Description:** The Route Process screen must provide three animated visualizations of the two-phase routing pipeline, selectable via the Tweaks panel.
- **Priority:** High
- **Component:** `src/components/RouteViz/RouteVizView.tsx`
- **Variants:**

| Variant | Description |
|---------|-------------|
| `pipeline` | Horizontal node graph: Request → Classify → Score → [ROUTE gate] → Model → Response |
| `decision` | Radial SVG tree: center classifier node with bezier paths to ranked model nodes |
| `timeline` | Vertical event log: timestamped entries (0ms, +12ms, +34ms, +41ms, +48ms, +TTFT) |

- **Acceptance Criteria:**
  - Given a sample prompt is selected or "Replay routing" is clicked, When the animation runs, Then each STAGES step activates sequentially at 520ms intervals
  - Given `routeViz = 'pipeline'`, When stage > 2, Then candidate bars animate from 0% to their confidence width
  - Given `routeViz = 'decision'`, When stage > 3, Then the winning bezier path highlights with the model's brand colour
  - Given the animation completes, When the "Routed to…" explanation renders, Then it correctly states the winner's model name, top reason, and category

---

### SRS-FR-005: Token & Cost Tracking Dashboard

- **Source:** Prototype tokens.jsx; CLAUDE.md token tracking
- **Description:** The Token Usage screen must display month-to-date token consumption and cost across all providers, loaded from SQLite usage records. Four KPI cards must animate count-up on mount.
- **Priority:** High
- **Component:** `src/components/Tokens/TokensView.tsx`
- **Acceptance Criteria:**
  - Given the Tokens view is opened, When SQLite usage records are loaded, Then the KPI cards display: (1) spend vs quota with budget bar, (2) avg cost/request, (3) total tokens (M), (4) active model count
  - Given no real usage records exist, When the view renders, Then static demonstration data is displayed
  - Given `totalSpend > 0.8 × monthlyBudget`, When the budget bar renders, Then the fill colour changes from `--accent` to `--caution`
  - Given the routing distribution bar renders, When model shares are calculated, Then each segment width equals `modelRequests / totalRequests × 100%`
  - Given per-model cards render, When LiveThroughput sparkline updates, Then bars refresh at 220ms intervals simulating live throughput

---

### SRS-FR-006: AI Configuration Panel

- **Source:** Prototype config.jsx; CLAUDE.md settings
- **Description:** The AI Configuration screen must allow the user to: manage API keys for all three providers, choose routing strategy, configure fallback chain, enable/disable models, set monthly spend cap, and reset all usage data.
- **Priority:** Critical
- **Component:** `src/components/Config/ConfigView.tsx`
- **Sub-requirements:**

| Sub-ID | Feature | Description |
|--------|---------|-------------|
| FR-006a | API Key Management | Paste, save, and mask keys per provider |
| FR-006b | Routing Strategy Toggle | Auto-route on/off |
| FR-006c | Decision Engine | Select: Classifier / Rules / Rules+Classifier |
| FR-006d | Fallback Chain | Enable/disable; display ordered fallback sequence |
| FR-006e | Model Registry | Per-model enable/disable toggle; show pricing and context |
| FR-006f | Spend Cap | Edit monthly budget (USD); edit alert threshold (%) |
| FR-006g | Reset Usage | Button that clears all SQLite usage_records for current month |

- **Acceptance Criteria:**
  - Given the user enters a new API key and clicks Save/Connect, When the key is written to SQLite (safeStorage-encrypted), Then the connection badge changes to "Connected"
  - Given the user clicks Reset Usage, When the confirmation dialog is accepted, Then all rows in `usage_records` are deleted and the Tokens view resets to zero
  - Given the user enables/disables a model toggle, When the setting is persisted, Then the router engine excludes disabled models from scoring on the next request

---

### SRS-FR-007: Model Bypass When No API Key Configured

- **Source:** New requirement — ADR-003
- **Description:** When a model is selected by the routing engine but its API key is not configured in SQLite, the system must bypass that model and select the next available model in the ranked list. If no models have keys configured, the system must display a setup prompt instead of attempting an API call.
- **Priority:** Critical
- **Component:** `electron/main.ts` (IPC stream-chat handler) + `src/lib/router.ts`
- **Acceptance Criteria:**
  - Given model A is ranked first but has no key, When routing executes, Then model B (next ranked, with a key) is selected and the UI shows the actual dispatched model
  - Given no providers have keys configured, When the user sends a message, Then `stream-error` IPC is emitted with message: `"No API keys configured. Go to AI Configuration to add provider keys."`
  - Given simulated mode (no Electron runtime), When the user sends a message, Then the simulated reply is used regardless of key availability
  - Given a model is disabled in the registry, When routing scores models, Then the disabled model is excluded before bypass logic runs (disabled ≠ bypassed; bypassed models may appear in inspector with a "No key" label)
- **Bypass Priority Order:** Disabled models → Unconfigured models → Configured, enabled models (scored)

---

### SRS-FR-008: SQLite Persistent Storage

- **Source:** New requirement — ADR-002
- **Description:** All application data must be stored in a SQLite database located at `%APPDATA%\LlmRouter\app.db`. This replaces the electron-store JSON files. The database must be initialised on first launch with schema migrations.
- **Priority:** Critical
- **Component:** `electron/db.ts` (new file — replaces `store.ts` + `usage-db.ts`)
- **Acceptance Criteria:**
  - Given the app launches for the first time, When `db.ts` initialises, Then all tables are created (conversations, messages, usage_records, settings, api_keys)
  - Given the app upgrades from a previous version, When the schema version differs, Then migrations run automatically before the app window opens
  - Given a conversation ends, When the assistant message is committed, Then the conversation, all messages, and the usage_record are written in a single SQLite transaction
  - Given the database is initialised, When WAL mode is enabled, Then concurrent reads from the renderer via IPC do not block ongoing writes
- **Database Location:** `%APPDATA%\LlmRouter\app.db`
- **Migration Tool:** Inline versioned migration runner in `electron/db.ts` (schema_version table)

---

### SRS-FR-009: Conversation & Message Persistence

- **Source:** Extended from FR-008
- **Description:** Each conversation session must be persisted in SQLite with all messages, routing decisions, and token usage. Users must be able to resume any prior conversation.
- **Priority:** Medium
- **Component:** `electron/db.ts`, `src/components/Chat/ChatView.tsx`
- **Acceptance Criteria:**
  - Given the user sends messages in a conversation, When the app restarts, Then the conversation history is reloaded from SQLite
  - Given a message is committed, When the routing_decision JSON is stored, Then it includes category, catIcon, signals, and ranked array
  - Given a user deletes a conversation, When confirmed, Then the conversation, all its messages, and associated usage_records are soft-deleted (deleted_at IS NOT NULL)

---

### SRS-FR-010: Usage Reset Functionality

- **Source:** New requirement — FR-006g
- **Description:** A "Reset Usage" action in AI Configuration must allow the user to clear all month-to-date token and cost records from SQLite. The action must require confirmation and be non-destructive to conversation history.
- **Priority:** High
- **Component:** `src/components/Config/ConfigView.tsx` + `electron/db.ts`
- **Acceptance Criteria:**
  - Given the user clicks "Reset Usage", When a confirmation dialog appears, Then it states: "This will delete all token usage records for the current month. Conversations will not be affected."
  - Given the user confirms, When the IPC `reset-usage` call completes, Then all rows where `month = STRFTIME('%Y-%m', 'now')` are deleted from `usage_records`
  - Given reset completes, When the Tokens view is next opened, Then all KPI values show 0 or their empty state
  - Given the user cancels the dialog, When no action is taken, Then usage_records are unchanged
- **IPC Channel:** `reset-usage` (new handler in `electron/main.ts`)

---

### SRS-FR-011: Window Chrome & Caption Controls

- **Source:** Prototype shell.jsx; WinUI 3 frameless window
- **Description:** The application window must use a custom frameless titlebar matching WinUI 3 conventions: app icon, title, min/max/close caption buttons. Caption buttons must be functional.
- **Priority:** High
- **Component:** `electron/main.ts` (window IPC) + `src/components/Shell/Shell.tsx`
- **Acceptance Criteria:**
  - Given the app window is open, When the user clicks the Minimize button, Then the window minimises to the taskbar
  - Given the app window is open, When the user clicks the Maximize button, Then the window toggles between maximised and restored state
  - Given the app window is open, When the user clicks the Close button, Then the window closes and the app exits
  - Given the window is in the drag region (titlebar), When the user drags, Then the window moves

---

## 5. Non-Functional Requirements & Quality Attributes

Aligned with iSAQB quality attribute taxonomy (ISO 25010):

| ID | Quality Attribute | Requirement | Metric / Target |
|----|-------------------|-------------|-----------------|
| SRS-NFR-001 | Performance — Routing | Phase 1 classification latency (local, no network) | < 10ms for messages up to 4096 chars |
| SRS-NFR-002 | Performance — Streaming | First token displayed after provider TTFT | Within 100ms of receiving first SSE `data:` line |
| SRS-NFR-003 | Performance — DB reads | SQLite read latency for usage aggregation | < 50ms for up to 10,000 usage records |
| SRS-NFR-004 | Performance — DB writes | SQLite write latency per message commit | < 20ms (synchronous write, WAL mode) |
| SRS-NFR-005 | Reliability | SSE connection resilience | AbortController cancellation within 500ms of user cancel action |
| SRS-NFR-006 | Reliability | Startup | App window visible within 3 seconds on a mid-range Windows 10 machine |
| SRS-NFR-007 | Security — Keys | API key storage | Encrypted with `electron.safeStorage` before writing to SQLite; never logged |
| SRS-NFR-008 | Security — Network | Outbound connections | Only to configured provider API endpoints (claude/openai/moonshot); no telemetry |
| SRS-NFR-009 | Security — IPC | contextBridge surface | All renderer access via typed `window.llmApi`; `nodeIntegration: false` enforced |
| SRS-NFR-010 | Maintainability | TypeScript coverage | Strict mode enabled; no `any` except vendored require() boundaries |
| SRS-NFR-011 | Maintainability | Schema migrations | Versioned migration table `schema_version`; each migration idempotent |
| SRS-NFR-012 | Usability | Fluent Design fidelity | Colour tokens, typography, spacing, and animations match WinUI 3 specification |
| SRS-NFR-013 | Usability — Bypass | No-key state | When a model is bypassed, the inspector shows "No key — bypassed" label in tertiary text colour |
| SRS-NFR-014 | Portability | Installer | NSIS installer produced by `electron-builder`; works on Windows 10 1809+ |
| SRS-NFR-015 | Observability | Error logging | All IPC handler errors written to `%APPDATA%\LlmRouter\error.log` with timestamp and stack |

---

## 6. System Interfaces & API Contracts

### 6.1 External Provider Interfaces

| Provider | Base URL | Protocol | Auth Header | Streaming |
|----------|----------|----------|-------------|-----------|
| Anthropic Claude | `https://api.anthropic.com/v1/messages` | HTTPS REST | `x-api-key: {key}` | SSE (`stream: true`) |
| OpenAI GPT | `https://api.openai.com/v1/chat/completions` | HTTPS REST | `Authorization: Bearer {key}` | SSE (`stream: true`) |
| Moonshot Kimi | `https://api.moonshot.cn/v1/chat/completions` | HTTPS REST | `Authorization: Bearer {key}` | SSE (OpenAI-compatible) |

### 6.2 Internal IPC API Contracts (`window.llmApi`)

All channels are defined in `electron/preload.ts` via `contextBridge.exposeInMainWorld`.

#### `streamChat(req: StreamRequest): Promise<void>`
Initiates a streaming request to the selected provider.
```typescript
interface StreamRequest {
  id: string;              // UUID — correlates token/end/error events
  modelId: LLMProviderType;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  systemPrompt?: string;
  maxTokens?: number;      // default: 4096
}
// Emits events: stream-token | stream-end | stream-error
```

#### `cancelStream(id: string): void`
Aborts the AbortController for the given stream ID. No response.

#### `getApiKeys(): Promise<Record<string, string>>`
Returns masked API key values (first 8 chars + bullet mask). Never returns plaintext.
```typescript
// Response example:
{ "claude": "sk-ant-ap•••••••••••••••••", "openai": "", "kimi": "" }
// Empty string means no key configured → model will be bypassed
```

#### `setApiKey(provider: string, key: string): Promise<void>`
Encrypts `key` with `safeStorage` and writes to SQLite `api_keys` table. Pass `""` to delete.

#### `getSettings(): Promise<AppSettings>`
Returns full settings record from SQLite.

#### `setSettings(partial: Partial<AppSettings>): Promise<void>`
Merges partial update into `settings` table.

#### `getUsage(): Promise<UsageRecord[]>`
Returns all usage records for the current month from SQLite.

#### `resetUsage(): Promise<{ deletedCount: number }>`
Deletes all rows from `usage_records` where `month = STRFTIME('%Y-%m', 'now')`.
```typescript
// Response:
{ "deletedCount": 42 }
```

#### IPC Events (renderer receives, not invoked)

| Channel | Payload | Description |
|---------|---------|-------------|
| `stream-token` | `(id: string, token: string)` | Single decoded token from SSE stream |
| `stream-end` | `(id: string, usage: TokenUsage)` | Stream complete; includes final token counts and cost |
| `stream-error` | `(id: string, error: string)` | Stream failed or model bypassed |

---

## 7. Data Architecture & Database Design

### 7.1 Data Strategy

| Aspect | Decision |
|--------|----------|
| Engine | SQLite (via `better-sqlite3`) — local file, no server |
| Location | `%APPDATA%\LlmRouter\app.db` |
| WAL Mode | Enabled on init (`PRAGMA journal_mode = WAL`) |
| Migration | Inline versioned runner in `electron/db.ts` (schema_version table) |
| API Key Encryption | `electron.safeStorage.encryptString()` → stored as BLOB in api_keys |
| Backup | User-initiated; no automatic remote backup (privacy constraint) |
| Previous Storage | electron-store JSON files (`config.json`, `usage.json`) — migrated on first launch |

### 7.2 Database Initialisation (electron/db.ts)

```typescript
import Database from 'better-sqlite3';
import { app } from 'electron';
import { join } from 'path';

const DB_PATH = join(app.getPath('userData'), 'app.db');
export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

runMigrations(db);
```

### 7.3 Data Entities Summary

| Entity | Table Name | Description |
|--------|-----------|-------------|
| Conversation | `conversations` | A chat session; groups messages together |
| Message | `messages` | Individual user or assistant turn |
| Usage Record | `usage_records` | Token consumption and cost per assistant message |
| Setting | `settings` | Key-value application preferences |
| API Key | `api_keys` | Encrypted API credentials per provider |
| Schema Version | `schema_version` | Migration tracking |

### 7.4 Data Validation Rules

| Field | Table | Rule |
|-------|-------|------|
| `model_id` | `messages`, `usage_records` | Must be one of: `claude-opus-4.5`, `claude-sonnet-4.5`, `gpt-5`, `gpt-5-mini`, `kimi-k2` |
| `role` | `messages` | Must be `'user'` or `'assistant'` |
| `tokens_in`, `tokens_out` | `usage_records` | Integer ≥ 0 |
| `cost_usd` | `usage_records` | REAL ≥ 0 |
| `provider` | `api_keys` | Must be one of: `claude`, `openai`, `kimi` |
| `key_ciphertext` | `api_keys` | BLOB — safeStorage encrypted; never store plaintext |

### 7.5 Data Retention Policy

| Data Type | Retention | Action |
|-----------|-----------|--------|
| Conversations & messages | Indefinite (user-controlled) | User can delete individual conversations |
| Usage records | User-controlled (reset via Config) | `reset-usage` IPC deletes current month |
| API keys | Until user explicitly removes | Deletion via empty string passed to `setApiKey` |
| Settings | Indefinite | Overwritten on each `setSettings` call |
| Error logs | Last 7 days | Rolled over on app startup |

---

## 8. Security Architecture

| ID | Category | Requirement | Implementation |
|----|----------|-------------|----------------|
| SEC-001 | Key Storage | API keys must never be stored in plaintext | `electron.safeStorage.encryptString()` before SQLite write; decrypted only in main process at call time |
| SEC-002 | Key Exposure | API keys must never be sent to renderer | IPC `getApiKeys` returns masked strings only; full key retrieved only within main process provider dispatch |
| SEC-003 | IPC Surface | Renderer must have no direct Node.js access | `nodeIntegration: false`, `contextIsolation: true`, `sandbox: false` (required for preload) |
| SEC-004 | Network | Only approved outbound hosts | App connects only to `api.anthropic.com`, `api.openai.com`, `api.moonshot.cn`; no other outbound |
| SEC-005 | Input Validation | Prevent prompt injection in system prompt | System prompt is hardcoded; user content is passed as `user` role, not injected into system prompt |
| SEC-006 | Logging | Secrets must never appear in logs | Logger filters fields: `apiKey`, `key_ciphertext`, `Authorization` header before writing |
| SEC-007 | DB File | SQLite file access control | File created with default OS permissions; no additional encryption (key encryption at field level is sufficient) |
| SEC-008 | Dependency | Known CVE scanning | `npm audit` run in CI before each release build; high/critical vulnerabilities block release |

---

## 9. Deployment Architecture

### 9.1 Build Pipeline

```
Developer Push / Tag
        │
        ▼
  npm run build
  ├── vite build          → dist/ (renderer)
  ├── tsc -p tsconfig.node.json → dist-electron/ (main + preload)
  └── electron-builder
      ├── Package renderer + electron into NSIS installer
      ├── Code sign (optional — requires Windows certificate)
      └── Output: release/AI Router Setup x.y.z.exe
```

### 9.2 Environment Strategy

| Environment | Purpose | Setup |
|-------------|---------|-------|
| Development | Local coding | `npm start` — Vite dev server on :5173 + Electron watches dist-electron/ |
| Preview | Visual QA (browser-only) | `npm run preview` — serves dist/ at :4173; no Electron runtime, simulated mode |
| Production | End-user install | NSIS installer from `release/` directory |

### 9.3 File Layout on User Machine

```
%APPDATA%\LlmRouter\
├── app.db              ← SQLite database (conversations, usage, keys, settings)
├── error.log           ← Rolling 7-day error log
└── (legacy: config.json, usage.json — migrated then preserved as backup)

%LOCALAPPDATA%\Programs\AI Router\
├── AI Router.exe
├── resources\
│   ├── app.asar
│   └── electron.asar
└── ...
```

### 9.4 Observability

| Mechanism | Detail |
|-----------|--------|
| Error logging | `electron/logger.ts` — writes timestamped JSON lines to `error.log`; rolled at 7 days |
| Dev Tools | `mainWindow.webContents.openDevTools({ mode: 'detach' })` in `NODE_ENV=development` |
| IPC tracing | Each IPC handler logs `[IPC] channel args` at debug level in dev mode |

---

## 10. Risks & Mitigation

| ID | Risk | Likelihood | Impact | Mitigation |
|----|------|------------|--------|------------|
| RSK-001 | `better-sqlite3` native module fails after Electron version bump | Medium | High | Pin Electron version; rebuild native modules with `electron-rebuild` post-install |
| RSK-002 | safeStorage decryption fails after OS user account change | Low | High | Show "Re-enter API keys" prompt if decryption throws; never crash silently |
| RSK-003 | SQLite file corruption (crash during write) | Low | High | WAL mode ensures atomic commits; add integrity check (`PRAGMA integrity_check`) on startup |
| RSK-004 | All configured providers are rate-limited simultaneously | Low | Medium | Display provider status in Config; suggest retry with exponential backoff |
| RSK-005 | electron-store migration loses existing data | Medium | Medium | Read electron-store JSON, insert into SQLite, rename JSON to `.bak` before deletion |
| RSK-006 | SSE stream hangs without closing | Low | Medium | Implement a 120-second timeout AbortController fallback on all streams |
| RSK-007 | Prototype CSS breaks on a future Electron Chromium version | Low | Low | CSS is standard; pin Chromium via Electron version; test in CI |

---

## 11. Entity Relationship Diagram

### 11.1 ERD (Crow's Foot Notation)

```
┌─────────────────────┐       ┌──────────────────────────────────┐
│   conversations      │       │           messages               │
├─────────────────────┤       ├──────────────────────────────────┤
│ id          TEXT PK  │──┐   │ id               TEXT PK         │
│ title       TEXT     │  └──<│ conversation_id  TEXT FK         │
│ created_at  INTEGER  │       │ role             TEXT            │
│ updated_at  INTEGER  │       │ content          TEXT            │
│ deleted_at  INTEGER  │       │ model_id         TEXT            │
└─────────────────────┘       │ category         TEXT            │
                               │ tokens_in        INTEGER         │
                               │ tokens_out       INTEGER         │
                               │ cost_usd         REAL            │
                               │ ttft_ms          REAL            │
                               │ confidence       INTEGER         │
                               │ routing_decision TEXT (JSON)     │
                               │ created_at       INTEGER         │
                               └──────────────┬───────────────────┘
                                              │ 1
                                              │
                                             < (0 or 1 usage record per assistant message)
                                              │
                               ┌──────────────▼───────────────────┐
                               │         usage_records            │
                               ├──────────────────────────────────┤
                               │ id              TEXT PK          │
                               │ message_id      TEXT FK (UNIQUE) │
                               │ conversation_id TEXT FK          │
                               │ model_id        TEXT             │
                               │ tokens_in       INTEGER          │
                               │ tokens_out      INTEGER          │
                               │ cost_usd        REAL             │
                               │ month           TEXT  (YYYY-MM)  │
                               │ timestamp       INTEGER          │
                               └──────────────────────────────────┘


┌─────────────────────┐       ┌─────────────────────────────────┐
│      api_keys        │       │           settings              │
├─────────────────────┤       ├─────────────────────────────────┤
│ id         INTEGER PK│       │ key         TEXT PK             │
│ provider   TEXT UNIQUE│      │ value       TEXT                │
│ ciphertext BLOB      │       │ updated_at  INTEGER             │
│ updated_at INTEGER   │       └─────────────────────────────────┘
└─────────────────────┘

┌─────────────────────┐
│   schema_version    │
├─────────────────────┤
│ version    INTEGER  │
│ applied_at INTEGER  │
│ description TEXT    │
└─────────────────────┘
```

### 11.2 SQLite DDL

```sql
-- Enable WAL mode and foreign keys (set via PRAGMA before table creation)
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Migration tracking
CREATE TABLE IF NOT EXISTS schema_version (
  version     INTEGER PRIMARY KEY,
  applied_at  INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  description TEXT    NOT NULL
);

-- Conversation sessions
CREATE TABLE IF NOT EXISTS conversations (
  id          TEXT    PRIMARY KEY,  -- UUID v4
  title       TEXT    NOT NULL DEFAULT 'New conversation',
  created_at  INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at  INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  deleted_at  INTEGER             -- NULL = active; soft delete
);

-- Individual messages within a conversation
CREATE TABLE IF NOT EXISTS messages (
  id               TEXT    PRIMARY KEY,  -- UUID v4
  conversation_id  TEXT    NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role             TEXT    NOT NULL CHECK(role IN ('user', 'assistant')),
  content          TEXT    NOT NULL,
  model_id         TEXT,               -- NULL for user messages
  category         TEXT,               -- router classification
  tokens_in        INTEGER DEFAULT 0,
  tokens_out       INTEGER DEFAULT 0,
  cost_usd         REAL    DEFAULT 0,
  ttft_ms          REAL,               -- time to first token (ms)
  confidence       INTEGER,            -- routing confidence 0–100
  routing_decision TEXT,               -- JSON blob of full RoutingDecision
  created_at       INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation
  ON messages(conversation_id, created_at);

-- Token usage records (one per assistant message)
CREATE TABLE IF NOT EXISTS usage_records (
  id               TEXT    PRIMARY KEY,  -- UUID v4
  message_id       TEXT    UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id  TEXT    NOT NULL REFERENCES conversations(id),
  model_id         TEXT    NOT NULL,
  tokens_in        INTEGER NOT NULL DEFAULT 0,
  tokens_out       INTEGER NOT NULL DEFAULT 0,
  cost_usd         REAL    NOT NULL DEFAULT 0,
  month            TEXT    NOT NULL    -- YYYY-MM for efficient monthly reset
    DEFAULT (strftime('%Y-%m', 'now')),
  timestamp        INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_usage_month
  ON usage_records(month);

CREATE INDEX IF NOT EXISTS idx_usage_model
  ON usage_records(model_id, month);

-- Encrypted API keys (one row per provider)
CREATE TABLE IF NOT EXISTS api_keys (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  provider    TEXT    NOT NULL UNIQUE,  -- 'claude' | 'openai' | 'kimi'
  ciphertext  BLOB    NOT NULL,         -- safeStorage encrypted
  updated_at  INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

-- Application settings (key-value)
CREATE TABLE IF NOT EXISTS settings (
  key         TEXT    PRIMARY KEY,
  value       TEXT    NOT NULL,         -- JSON serialised value
  updated_at  INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

-- Seed version 1
INSERT OR IGNORE INTO schema_version (version, description)
  VALUES (1, 'Initial schema: conversations, messages, usage_records, api_keys, settings');
```

### 11.3 Key Queries

**Monthly spend aggregation (Tokens view):**
```sql
SELECT
  model_id,
  COUNT(*)          AS request_count,
  SUM(tokens_in)    AS total_tokens_in,
  SUM(tokens_out)   AS total_tokens_out,
  SUM(cost_usd)     AS total_spend
FROM usage_records
WHERE month = strftime('%Y-%m', 'now')
GROUP BY model_id;
```

**Reset current month usage:**
```sql
DELETE FROM usage_records
WHERE month = strftime('%Y-%m', 'now');
```

**Load conversation history:**
```sql
SELECT * FROM messages
WHERE conversation_id = ?
  AND role IN ('user', 'assistant')
ORDER BY created_at ASC;
```

---

## 12. Appendix

### 12.1 Implementation Checklist

The following items require code changes beyond the current implementation:

| # | Item | File(s) | Priority |
|---|------|---------|----------|
| 1 | Create `electron/db.ts` with SQLite init + WAL + migrations | `electron/db.ts` (new) | Critical |
| 2 | Implement all 5 tables with DDL above | `electron/db.ts` | Critical |
| 3 | Migrate `electron/store.ts` API key functions to SQLite + safeStorage | `electron/db.ts` | Critical |
| 4 | Migrate `electron/usage-db.ts` to SQLite | `electron/db.ts` | Critical |
| 5 | Add `reset-usage` IPC handler to `electron/main.ts` | `electron/main.ts` | High |
| 6 | Add model bypass logic: filter models without keys before scoring | `electron/main.ts` (stream-chat handler) | Critical |
| 7 | Update `router.ts` to accept `enabledModelIds` parameter for scoring | `src/lib/router.ts` | Critical |
| 8 | Add `resetUsage()` to `window.llmApi` preload surface | `electron/preload.ts` | High |
| 9 | Add Reset Usage button + confirmation dialog to `ConfigView.tsx` | `src/components/Config/ConfigView.tsx` | High |
| 10 | Show "No key — bypassed" label in routing inspector for skipped models | `src/components/Chat/ChatView.tsx` | Medium |
| 11 | Load usage from SQLite (replace static data) in `TokensView.tsx` | `src/components/Tokens/TokensView.tsx` | High |
| 12 | Persist conversations + messages to SQLite after each stream-end | `electron/main.ts` | Medium |
| 13 | Install `better-sqlite3` and its TypeScript types | `package.json` | Critical |
| 14 | Add `electron-rebuild` post-install step for native modules | `package.json` scripts | Critical |

### 12.2 Routing Scoring Formula

```
score(model, signals) =
  taskFit(model, category) × 34      // 0 or 34 points
  + (model.quality / 5) × signals.quality × 26
  + (model.speed   / 5) × signals.speed   × 20
  + (model.cost    / 5) × signals.cost    × 22
  + contextBonus(model, signals.context)   // 0, 8, or 18 points

Where:
  taskFit = 1 if model.strengths ∩ fitMap[category] ≠ ∅
  contextBonus = 18 if ctx ≥ 256K, 8 if ctx ≥ 200K, 0 otherwise (when signals.context > 0.55)
  confidence = round(score / topScore × 100), minimum 8
```

### 12.3 Routing Category → Model Mapping

| Category | Primary Signal | Top Model (typical) |
|----------|---------------|---------------------|
| Code | code strengths + quality 0.9 | claude-sonnet-4.5 or claude-opus-4.5 |
| Reasoning | reasoning strengths + quality 0.9 | claude-opus-4.5 or gpt-5 |
| Writing | writing strengths + cost 0.4 | claude-sonnet-4.5 |
| Long-context | ctx ≥ 256K bonus + context signal | kimi-k2 |
| Quick chat | cost 0.85 + speed 0.9 | gpt-5-mini or kimi-k2 |
| General chat | cost 0.85 + balanced | gpt-5-mini or kimi-k2 |
| Vision | vision strengths + quality 0.75 | claude-opus-4.5 or gpt-5 |

### 12.4 Glossary

| Term | Definition |
|------|------------|
| Phase 1 | The classification and model-scoring step; runs locally in < 10ms |
| Phase 2 | The API dispatch and streaming step; duration depends on provider |
| Bypass | Excluding a model from Phase 2 because no API key is configured |
| Confidence | Normalised score relative to the top-ranked model, expressed as 8–100% |
| MTD | Month-to-Date — the period for usage aggregation (current calendar month) |
| WAL | Write-Ahead Logging — SQLite journal mode enabling concurrent reads during writes |
| TTFT | Time to First Token — latency between request dispatch and first streamed token |
| Inspector | The routing side panel showing live Phase 1 signals and Phase 2 model scores |

### 12.5 References

- iSAQB Curriculum CPSA-A: https://www.isaqb.org/certifications/cpsa-certifications/cpsa-advanced-level/
- ISO/IEC 29148:2018 — Requirements engineering
- [better-sqlite3 API docs](https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md)
- [Electron safeStorage API](https://www.electronjs.org/docs/latest/api/safe-storage)
- [Anthropic Messages API — Streaming](https://docs.anthropic.com/en/api/messages-streaming)
- [OpenAI Chat Completions — Streaming](https://platform.openai.com/docs/api-reference/streaming)
- [Moonshot AI API Reference](https://platform.moonshot.cn/docs/api/chat)
- [12-Factor App](https://12factor.net/)
