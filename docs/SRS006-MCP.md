# Software Requirements Specification (SRS)
## SRS006 — Model Context Protocol (MCP) Integration

**Document ID:** SRS006-MCP
**Document Version:** 1.0
**Status:** Draft
**Prepared by:** Senior Software Architect (iSAQB CPSA-A aligned)
**Date:** 2026-06-02
**Standard:** iSAQB CPSA-A / ISO/IEC 29148:2018
**Target Platform:** Windows Desktop (Electron + React/TypeScript, Fluent Design)
**Related Docs:** [`docs/SRS.md`](./SRS.md), [`docs/PRD005.md`](./PRD005.md) (Local Proxy AI Gateway)

---

## Table of Contents

1. [Introduction](#1-introduction)
2. [System Overview](#2-system-overview)
3. [Architecture Overview](#3-architecture-overview)
4. [Functional Requirements](#4-functional-requirements)
5. [Non-Functional Requirements](#5-non-functional-requirements)
6. [System Interfaces & IPC Contracts](#6-system-interfaces--ipc-contracts)
7. [Data Architecture & Database Design](#7-data-architecture--database-design)
8. [Security Architecture](#8-security-architecture)
9. [Deployment & Migration](#9-deployment--migration)
10. [Risks & Mitigation](#10-risks--mitigation)
11. [Entity Relationship Diagram](#11-entity-relationship-diagram)
12. [Appendix](#12-appendix)

---

## 1. Introduction

### 1.1 Purpose
This SRS defines the functional and non-functional requirements for adding **Model Context Protocol (MCP)** support to the LLM Router Desktop App. It is the authoritative implementation guide for the MCP registry, its real-protocol client runtime, its integration into the routing decision engine and route-process visualization, and its per-workspace / per-conversation enablement across the Configuration, Chat, and Workspace surfaces.

**Intended audience:** Electron/TypeScript engineers, frontend (React) engineers, QA, and product stakeholders.

### 1.2 Scope
**In scope**
- A new **Configuration → "MCP"** tab: animated mermaid topology visualization + a CRUD grid (add/edit via modal) of MCP servers (columns: name, description, status).
- A **real MCP protocol client** in the Electron main process supporting **stdio** (local command) and **HTTP/SSE** (remote) transports, with connection lifecycle, capability/tool discovery, and a tool-call execution loop.
- **Export/Import** of the MCP registry as JSON (download + import that merges only servers not already present).
- **Routing-engine integration**: a deterministic `decideMcp` step that auto-selects relevant enabled MCPs per message (with manual override), surfaced as a new node in the Route-process visualization and the in-chat routing trace.
- **Chat composer changes**: shrink the existing attach-workspace-files button and add a new "+" MCP control to enable/disable MCPs for the current conversation.
- **Per-workspace persistence** of MCP enablement, reflected on the Workspace page (File memory occupies one half, an MCP enable/disable list the other half).

**Out of scope**
- Authoring/publishing MCP servers themselves.
- Remote multi-user sync of MCP registries; cloud hosting.
- Non-Windows packaging specifics (architecture remains OS-portable).
- OAuth interactive flows for MCP auth (static token/header only in v1).

### 1.3 Definitions & Acronyms

| Term | Definition |
|------|------------|
| MCP | Model Context Protocol — open standard for connecting LLMs to external tools/resources |
| MCP Server | An external process/endpoint exposing tools, resources, and prompts over MCP |
| MCP Client | The component (in this app, in the Electron main process) that connects to MCP servers |
| Transport | The MCP connection channel: **stdio** (spawned local process) or **HTTP/SSE** (remote URL) |
| Tool | An MCP-exposed callable function the LLM may invoke during a turn |
| Capability | A tool/resource/prompt advertised by an MCP server after the `initialize` handshake |
| Tool-call loop | The cycle: model emits tool call → app executes via MCP → result fed back → model continues |
| `decideMcp` | Deterministic function selecting relevant MCPs for a message (analog of `decideConnectors`) |
| Registry | The global set of configured MCP servers (settings-backed) |
| IPC | Electron main ↔ renderer inter-process communication |
| FR / NFR / ADR / ERD | Functional / Non-Functional Requirement / Architecture Decision Record / Entity-Relationship Diagram |

### 1.4 References
- Model Context Protocol specification — https://modelcontextprotocol.io
- `@modelcontextprotocol/sdk` (TypeScript SDK) — MCP client/transport reference
- Existing connector subsystem (closest in-app analog): [`src/lib/ConnectorContext.ts`](../src/lib/ConnectorContext.ts), [`electron/connectors/index.ts`](../electron/connectors/index.ts)
- Routing engine: [`src/lib/router.ts`](../src/lib/router.ts) (`decideConnectors`, `evaluateRules`), [`electron/proxy/router.ts`](../electron/proxy/router.ts)
- Route visualization: [`src/components/RouteViz/RouteVizView.tsx`](../src/components/RouteViz/RouteVizView.tsx)
- Persistence pattern: [`electron/db.ts`](../electron/db.ts) (`getConnectorConfig`/`setConnectorConfig`, `getAllSettings`/`setSettings`)

---

## 2. System Overview

### 2.1 System Context
MCP support extends three existing surfaces and adds one main-process subsystem. The **MCP Manager** (main process) owns live connections; the renderer interacts only through typed IPC on `window.llmApi`, consistent with the existing connector/settings architecture.

```mermaid
graph TD
  subgraph Renderer["Renderer (React)"]
    CfgMCP["Config ▸ MCP Tab<br/>(viz + CRUD grid + modal)"]
    Chat["Chat ▸ composer<br/>(small attach + MCP '+')"]
    WS["Workspace ▸ memory | MCP list"]
    RViz["Route process ▸ MCP block"]
  end
  subgraph Main["Electron Main"]
    IPC["IPC handlers (window.llmApi)"]
    MGR["MCP Manager<br/>(lifecycle, tool registry)"]
    DEC["decideMcp() (shared with router)"]
    DB[("SQLite (node:sqlite)<br/>settings + mcp tables")]
  end
  subgraph External["External MCP Servers"]
    STDIO["stdio server<br/>(spawned process)"]
    HTTP["HTTP/SSE server<br/>(remote URL)"]
  end
  CfgMCP <-->|get/set/test/export/import| IPC
  Chat <-->|enabled set, tool events| IPC
  WS <-->|per-workspace toggles| IPC
  RViz <-->|decision trace| IPC
  IPC --> MGR
  IPC --> DB
  MGR -->|JSON-RPC initialize/listTools/callTool| STDIO
  MGR -->|JSON-RPC over SSE| HTTP
  MGR --> DB
  DEC --> MGR
```

### 2.2 System Goals
- **GOAL-001:** Let users register, visualize, and manage MCP servers entirely within the app, with no manual config-file editing.
- **GOAL-002:** Connect to real MCP servers and make their tools available to the active LLM during a chat turn.
- **GOAL-003:** Decide automatically (with manual override) which enabled MCPs are relevant to each message, and make that decision observable in the routing visualization.
- **GOAL-004:** Persist MCP enablement at the workspace level so behavior is consistent across Chat, Workspace, and Proxy.

### 2.3 Constraints

| Type | Constraint |
|------|------------|
| Technology | TypeScript; React 19; Electron; **SQLite via `node:sqlite`** (no external DB — deliberate, see ADR-006) |
| Process model | All MCP connections live in the **main** process; renderer is sandboxed (`contextIsolation: true`) |
| Persistence | Reuse the existing key-value `settings` table + new dedicated tables; schema migration **V7** |
| Security | stdio transport spawns local processes → treated as a high-risk capability gated behind explicit enable + approval |
| Compatibility | Must not regress existing connector, routing, proxy, or workspace behavior |

---

## 3. Architecture Overview

### 3.1 Architectural Style
Layered + event-driven, mirroring the existing app: **renderer (presentation) → IPC (contract) → main-process services (MCP Manager, DB) → external processes/endpoints**. The MCP Manager is a long-lived singleton holding a connection pool and an aggregated tool registry. Decision logic (`decideMcp`) is a pure function shared between the renderer trace and the proxy path, exactly as `decideConnectors`/`selectModelForProxy` are today.

### 3.2 Component Breakdown

| Component | Location (new unless noted) | Responsibility |
|-----------|------------------------------|----------------|
| MCP Config Tab | `src/components/Config/McpTab.tsx` | Topology viz + CRUD grid; opens edit modal; export/import buttons |
| MCP Edit Modal | `src/components/Config/McpModal.tsx` | Add/edit a server (name, description, transport, command/args/env or url/auth) |
| MCP Topology Viz | `src/components/Config/McpTopology.tsx` | Futuristic animated mermaid diagram; re-renders on registry/status change (reuses `MermaidDiagram` render path) |
| MCP Context | `src/lib/McpContext.ts` | Renderer context exposing `enabledServers: Set<string>` + run/list helpers (analog of `ConnectorContext`) |
| `decideMcp()` | `src/lib/mcp.ts` (+ used by `electron/proxy/router.ts`) | Deterministic per-message MCP relevance scoring |
| MCP Manager | `electron/mcp/manager.ts` | Connection lifecycle, `initialize`, tool discovery, `callTool`, health/status, reconnect |
| MCP transports | `electron/mcp/transport.stdio.ts`, `electron/mcp/transport.http.ts` | stdio spawn + HTTP/SSE client |
| MCP registry store | `electron/db.ts` (extend) | `get/setMcpRegistry`, per-workspace toggle CRUD, export/import |
| Config tab host | `src/components/Config/ConfigView.tsx` (modify) | Add `'mcp'` to `TabId` + tab button + render |
| Route viz | `src/components/RouteViz/RouteVizView.tsx` (modify) | Insert "MCP select" stage/node |
| Chat composer | `src/components/Chat/ChatView.tsx` (modify) | Shrink attach button; add MCP "+" popover; tool-call loop wiring |
| Workspace page | `src/components/Workspace/WorkspaceView.tsx` (modify) | Split right pane: memory ½ + MCP toggle list ½ |

### 3.3 Architecture Decision Records

#### ADR-001: MCP connections live in the Electron main process
- **Status:** Accepted
- **Context:** stdio transport must spawn child processes and HTTP/SSE needs unrestricted sockets; the renderer is sandboxed.
- **Decision:** A singleton **MCP Manager** in main owns all connections; renderer uses IPC only.
- **Rationale:** Matches existing connector runtime ([`electron/connectors/index.ts`](../electron/connectors/index.ts)); preserves `contextIsolation`.
- **Consequences:** All MCP actions are async IPC round-trips; tool-call streaming needs main→renderer events (reuse the `onProxyEvent`/`onToken` event pattern).

#### ADR-002: Reuse the official MCP TypeScript SDK
- **Status:** Accepted
- **Context:** Implementing JSON-RPC framing, `initialize` handshake, and SSE by hand is error-prone.
- **Decision:** Depend on `@modelcontextprotocol/sdk` for client + stdio/HTTP transports.
- **Rationale:** Spec-correct, maintained, reduces surface area.
- **Consequences:** One new runtime dependency; must pin a version and verify ESM compatibility (`"type": "module"`).

#### ADR-003: `decideMcp` mirrors `decideConnectors` (deterministic, pure)
- **Status:** Accepted
- **Context:** Requirement #3 — the system decides which MCP to use; must be observable and reproducible.
- **Decision:** A pure function scores each enabled MCP against the message (keyword/tool-name/description match) returning an `McpDecision` attached to `RoutingDecision`.
- **Rationale:** Determinism requirement already established for routing; reuses the visualization plumbing (`connectorCheck` → new `mcpCheck`).
- **Consequences:** Auto-selection is heuristic in v1; manual per-conversation override always wins.

#### ADR-004: Tool-call execution loop wraps the existing stream
- **Status:** Accepted
- **Context:** Real MCP requires the model to call tools mid-turn; current providers stream text only.
- **Decision:** Extend the provider request with tool definitions (from selected MCP servers) and add an orchestration loop: stream → if tool_use → execute via MCP Manager → append tool result → continue, until a final text answer.
- **Rationale:** Necessary for real-protocol value; isolates the change to the provider/stream layer.
- **Consequences:** Provider adapters must support tool/function calling; loop needs a max-iteration guard (NFR) and new stream phases (`tool-calling`).

#### ADR-005: Three-level enablement (global registry → workspace → conversation)
- **Status:** Accepted
- **Context:** Requirements #4 and #5 — per-conversation toggles, persisted at workspace level.
- **Decision:** Global registry defines servers; **workspace** rows persist enable/disable (source of truth); a **conversation** ephemeral override layer (defaulted from workspace) applies for the active chat.
- **Rationale:** Matches `workspace_files.enabled` precedent; persistence requirement is explicitly "workspace level".
- **Consequences:** Effective-enabled = conversation override ?? workspace toggle ?? `false`.

#### ADR-006: Continue with embedded SQLite (deviation from PostgreSQL default)
- **Status:** Accepted
- **Context:** House standard defaults to PostgreSQL, but this is a single-user **desktop** app already on `node:sqlite` (schema V6).
- **Decision:** Add MCP tables as **migration V7** in the existing SQLite DB; no external database.
- **Rationale:** Zero-infra, offline-first desktop product; consistency with `workspaces`/`workspace_files`/`settings`.
- **Consequences:** ERD/DDL expressed in SQLite dialect (Section 7/11).

### 3.4 Routing pipeline (with MCP)

```mermaid
flowchart LR
  A[Ingest] --> B[Analyze / classify]
  B --> C[Score models]
  C --> D[Connector check]
  D --> E{{MCP select<br/>decideMcp + manual}}
  E --> G[Route gate]
  G --> H[Dispatch + tool-call loop]
  H --> I[Respond]
```

---

## 4. Functional Requirements

> Conventions: each FR is testable. Priority ∈ {Critical, High, Medium, Low}.

### 4.1 MCP Registry & Configuration Tab

**SRS-FR-001 — MCP tab in Configuration**
- **Source:** User req #1
- **Description:** Add a fourth Configuration tab labeled "MCP" to `ConfigView.tsx` (`TabId` gains `'mcp'`), persisted via the existing `localStorage` tab memory.
- **Priority:** Critical · **Component:** `ConfigView.tsx`, `McpTab.tsx`
- **Acceptance:** Given the Configuration page, When the user clicks "MCP", Then the MCP tab renders and the selection persists across app restart.

**SRS-FR-002 — Animated topology visualization**
- **Source:** Req #1 ("most futuristic, animated, refresh after update")
- **Description:** Above the grid, render a mermaid diagram showing the app (hub) connected to each MCP server node, color/badge-coded by live status (connected / connecting / error / disabled). The diagram MUST re-render whenever the registry or any server status changes.
- **Priority:** High · **Component:** `McpTopology.tsx` (reuses the `MermaidDiagram` render path from [`src/components/Chat/MermaidDiagram.tsx`](../src/components/Chat/MermaidDiagram.tsx))
- **Acceptance:** Given N servers, When a server is added/edited/removed or its status changes, Then the diagram re-renders within 500 ms reflecting the new topology and statuses; animated edge/pulse styling indicates active connections.

**SRS-FR-003 — MCP grid (list)**
- **Source:** Req #1
- **Description:** Below the viz, a grid lists all registered MCP servers with **minimum** columns: **Name**, **Description**, **Status**, plus row actions (Edit, Delete, Enable toggle, Test connection).
- **Priority:** Critical · **Component:** `McpTab.tsx`
- **Acceptance:** Given ≥1 server, Then each appears as a row with name/description/status and working Edit/Delete/Toggle/Test actions.

**SRS-FR-004 — Add/Edit via modal**
- **Source:** Req #1
- **Description:** "Add MCP" and per-row "Edit" open a modal (`McpModal.tsx`) capturing: name, description, transport (`stdio | http`), and transport-specific fields — stdio: `command`, `args[]`, `env{}`; http: `url`, optional `authHeader`. Validation prevents duplicate names and empty required fields.
- **Priority:** Critical · **Component:** `McpModal.tsx`
- **Acceptance:** Given the modal, When valid data is saved, Then the server persists and appears in the grid + topology; When invalid, Then inline validation blocks save.

**SRS-FR-005 — Test connection**
- **Description:** A "Test" action triggers a real `initialize` handshake and tool discovery; result (success + tool count, or error message) is shown and the row status updates.
- **Priority:** High · **Component:** `McpManager.testServer`
- **Acceptance:** Given a reachable server, When tested, Then status → "connected (k tools)"; Given an unreachable/invalid server, Then status → "error" with a readable message.

### 4.2 Export / Import

**SRS-FR-006 — Export registry**
- **Source:** Req #2
- **Description:** An "Export" button downloads the full MCP registry as a JSON file via a native save dialog (new main handler using `dialog.showSaveDialog` — the app has no existing download path; this is the reusable precedent).
- **Priority:** High · **Component:** `electron/main.ts` (`export-mcp-registry`)
- **Acceptance:** Given ≥1 server, When Export is clicked, Then a `mcp-registry.json` is written containing all servers (secrets handling per SEC-004).

**SRS-FR-007 — Import registry (merge, non-destructive)**
- **Source:** Req #2 ("import again replacing what MCP that hasn't listed yet")
- **Description:** An "Import" button opens a file picker; the system adds **only** servers whose identity (name) is **not already present**; existing servers are left untouched. A summary reports added/skipped counts.
- **Priority:** High · **Component:** `electron/main.ts` (`import-mcp-registry`), merge logic in `db.ts`
- **Acceptance:** Given an import file with some new and some existing servers, When imported, Then only new servers are added, existing ones are unchanged, and the UI reports "X added, Y skipped".

### 4.3 Real MCP Client Runtime

**SRS-FR-008 — Connection lifecycle**
- **Description:** The MCP Manager connects to every **effectively-enabled** server (stdio: spawn process; http: open SSE), performs the MCP `initialize` handshake, and maintains health with automatic reconnect/backoff. Disabling a server or quitting the app cleanly tears down connections/child processes.
- **Priority:** Critical · **Component:** `electron/mcp/manager.ts`
- **Acceptance:** Enabling a server establishes a connection and discovers tools; disabling releases the process/socket; no orphaned child processes remain after app quit.

**SRS-FR-009 — Capability/tool discovery**
- **Description:** After `initialize`, the Manager calls `tools/list` (and may cache resources/prompts) and aggregates a per-server tool registry, cached in the DB for fast UI display.
- **Priority:** Critical · **Acceptance:** Connected servers expose their tool names/descriptions to the grid (tooltip/expand) and to `decideMcp`.

**SRS-FR-010 — Tool-call execution loop**
- **Source:** Req #3 (runtime "use" of MCP) + ADR-004
- **Description:** During a chat turn, the selected servers' tools are passed to the provider as tool definitions. When the model emits a tool call, the app executes it via the MCP Manager and returns the result to the model, looping until a final answer or a max-iteration cap. Each tool call/result is surfaced as a stream event and shown in the chat trace.
- **Priority:** Critical · **Component:** `ChatView.tsx` send flow + provider adapters + `manager.callTool`
- **Acceptance:** Given an enabled MCP with a tool relevant to the prompt, When the user sends a message, Then the model invokes the tool, the app executes it, and the final answer reflects the tool result; the trace lists each tool call.

### 4.4 Routing-Engine Integration & Visualization

**SRS-FR-011 — `decideMcp` auto-selection**
- **Source:** Req #3; ADR-003
- **Description:** A deterministic `decideMcp(text, enabledServers)` scores each enabled server (by tool-name/description/keyword relevance) and returns an `McpDecision { selected: string[]; perServer: {id, score, reasons}[]; confidence }`, attached to `RoutingDecision.mcpCheck`. Runs after the connector check, before dispatch.
- **Priority:** High · **Component:** `src/lib/mcp.ts`, consumed in `ChatView.tsx` and `electron/proxy/router.ts`
- **Acceptance:** Same input + same enabled set ⇒ identical selection; selection is a subset of enabled servers.

**SRS-FR-012 — Manual override per conversation**
- **Description:** Manual per-conversation enable/disable (SRS-FR-016) overrides auto-selection: a manually-disabled server is never used even if `decideMcp` selects it; a manually-enabled server is always offered.
- **Priority:** High · **Acceptance:** Toggling a server off for the conversation excludes it from the tool set for subsequent messages.

**SRS-FR-013 — Route-process visualization block**
- **Source:** Req #3 ("impact route process page")
- **Description:** Add an "MCP select" node/stage to `RouteVizView.tsx` (and the in-chat `RoutingTrace.tsx`) showing chosen servers and confidence, consistent with the existing "Connector check" node.
- **Priority:** Medium · **Component:** `RouteVizView.tsx`, `RoutingTrace.tsx`
- **Acceptance:** After a routed message, the visualization shows the MCP node with the selected server names (or "none").

**SRS-FR-014 — Global gating from General tab**
- **Source:** Req #3 ("embedded in the rules engine after internal functionality on tab General")
- **Description:** MCP participates only when globally enabled. A global "MCP" master switch is added to the **General** tab alongside existing internal functionality (connectors), backed by `AppSettings.mcpEnabled`. When off, `decideMcp` returns empty and no tools are attached.
- **Priority:** High · **Component:** `GeneralTab.tsx`, `AppSettings`
- **Acceptance:** With the master switch off, no MCP tools are attached on any conversation or proxy request.

### 4.5 Chat Composer

**SRS-FR-015 — Compact attach button**
- **Source:** Req #4
- **Description:** Reduce the visual footprint of the existing "attach workspace files" button in the composer (icon-only, smaller) to make room for the new MCP control, preserving its enabled-files badge and disabled state when no workspace is active.
- **Priority:** Medium · **Component:** `ChatView.tsx`, `src/styles/chat.css`
- **Acceptance:** The attach button is visibly smaller and still functional (panel opens, badge count shown).

**SRS-FR-016 — MCP "+" enable/disable control (per conversation)**
- **Source:** Req #4
- **Description:** Add a "+" icon button next to the attach button opening a popover (reuse `.attach-panel` styling) listing registry servers with per-conversation toggles and a count badge. Toggles seed from the active workspace's persisted state and apply to the current conversation.
- **Priority:** High · **Component:** `ChatView.tsx`, `McpContext.ts`
- **Acceptance:** Opening the "+" popover lists servers; toggling changes which MCPs are offered to the next message; the badge reflects the enabled count.

### 4.6 Workspace-Level Persistence & Page

**SRS-FR-017 — Per-workspace MCP enablement (persisted)**
- **Source:** Req #5
- **Description:** Enable/disable state for each MCP server persists **per workspace** in SQLite (new `workspace_mcp_state` table), serving as the default for conversations opened in that workspace and influencing proxy requests mapped to that workspace.
- **Priority:** Critical · **Component:** `electron/db.ts`, IPC
- **Acceptance:** Toggling a server in workspace A persists across restart and does not affect workspace B; a new conversation in A inherits A's toggles.

**SRS-FR-018 — Workspace page split layout**
- **Source:** Req #5
- **Description:** On the Workspace page right pane, lay out **File memory on one half and an MCP enable/disable list on the other half** (responsive: side-by-side on wide, stacked on narrow). The MCP list reuses the file-row/Toggle visual pattern.
- **Priority:** High · **Component:** `WorkspaceView.tsx`, `src/styles/workspace.css`
- **Acceptance:** The workspace right pane shows File memory and the MCP toggle list each occupying ~50%; toggling persists per SRS-FR-017.

**SRS-FR-019 — Proxy honors workspace MCP state**
- **Description:** Proxy endpoints mapped to a workspace use that workspace's enabled MCP set when routing/serving (consistency with PRD005 behavior for memory/files).
- **Priority:** Medium · **Component:** `electron/proxy/server.ts`
- **Acceptance:** A proxy request on a workspace-mapped endpoint offers exactly that workspace's enabled MCP tools.

---

## 5. Non-Functional Requirements

| ID | Quality Attribute | Requirement | Metric / Target |
|----|-------------------|-------------|-----------------|
| SRS-NFR-001 | Performance | Topology re-render after change | < 500 ms |
| SRS-NFR-002 | Performance | `decideMcp` added latency per message | < 15 ms for ≤ 50 servers |
| SRS-NFR-003 | Performance | MCP connect/`initialize` handshake | < 3 s (stdio) / < 5 s (http) before timeout → error status |
| SRS-NFR-004 | Reliability | Tool-call loop guard | Hard cap (default 8 iterations) to prevent infinite loops; surfaced as error |
| SRS-NFR-005 | Reliability | Reconnect | Exponential backoff (cap 30 s); UI shows "reconnecting" |
| SRS-NFR-006 | Resource hygiene | Process teardown | Zero orphaned stdio child processes after disable/quit |
| SRS-NFR-007 | Security | stdio spawn approval | First enable of a stdio server requires explicit user confirmation (reuse connector approval gate) |
| SRS-NFR-008 | Security | Secret handling | `authHeader`/`env` secrets never logged; redaction on export by default (SEC-004) |
| SRS-NFR-009 | Maintainability | Pattern reuse | MCP config CRUD mirrors `get/setConnectorConfig`; ≥ 80% unit coverage on `decideMcp`, merge-import, effective-enabled resolution |
| SRS-NFR-010 | Usability | Non-blocking failures | A failing MCP degrades gracefully: the chat continues without that tool, with a visible notice |
| SRS-NFR-011 | Observability | Tracing | Each tool call logged with server, tool, duration, ok/err; visible in chat trace and (optionally) proxy logs |
| SRS-NFR-012 | Portability | Transport parity | stdio and HTTP/SSE both first-class on Windows; URLs validated, localhost allowed |
| SRS-NFR-013 | Compatibility | No regressions | Existing connectors, routing, proxy, workspace flows unchanged when MCP master switch is off |

---

## 6. System Interfaces & IPC Contracts

New `window.llmApi` methods (preload + `LLMApi` in [`src/lib/types.ts`](../src/lib/types.ts)), following the connector method conventions:

```ts
// Registry CRUD (global)
getMcpRegistry: () => Promise<McpServer[]>;
saveMcpServer: (server: McpServer) => Promise<{ ok: boolean; error?: string }>;
deleteMcpServer: (id: string) => Promise<void>;
testMcpServer: (id: string) => Promise<{ ok: boolean; toolCount?: number; error?: string }>;

// Export / Import
exportMcpRegistry: () => Promise<{ ok: boolean; filePath?: string }>;          // save dialog
importMcpRegistry: () => Promise<{ ok: boolean; added: number; skipped: number; error?: string }>;

// Live status & tools
listMcpStatus: () => Promise<McpStatus[]>;                                      // {id, state, toolCount, error?}
listMcpTools: (id: string) => Promise<McpToolInfo[]>;

// Per-workspace enablement
getWorkspaceMcpState: (workspaceId: string) => Promise<Record<string, boolean>>;
setWorkspaceMcpEnabled: (workspaceId: string, mcpId: string, enabled: boolean) => Promise<void>;

// Runtime (used by the chat tool-call loop)
mcpCallTool: (req: { serverId: string; tool: string; args: Record<string, unknown> })
  => Promise<{ ok: boolean; result?: unknown; error?: string }>;

// Events (main → renderer), reusing the onProxyEvent/onToken pattern
onMcpEvent: (cb: (e: McpEvent) => void) => () => void;  // status changes, tool-call start/end
```

Core types (added to `src/lib/types.ts`):

```ts
export type McpTransport = 'stdio' | 'http';
export type McpState = 'disabled' | 'connecting' | 'connected' | 'error';

export interface McpServer {
  id: string;
  name: string;                 // unique identity (used by import merge)
  description: string;
  transport: McpTransport;
  // stdio
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  // http/sse
  url?: string;
  authHeader?: string;          // secret — redacted on export by default
  enabledGlobal: boolean;       // present in registry / master-eligible
  createdAt: number;
  updatedAt: number;
}

export interface McpDecision {
  selected: string[];                                   // server ids chosen this message
  perServer: { id: string; score: number; reasons: string[] }[];
  confidence: number;                                   // 0–100
}
// RoutingDecision gains optional: mcpCheck?: McpDecision;
// StreamPhase gains: 'tool-calling'
// AppSettings gains: mcpEnabled: boolean; mcpSelection: 'auto' | 'manual' | 'hybrid';
```

DB functions (in `electron/db.ts`, mirroring `getConnectorConfig`/`setConnectorConfig` and `workspace_files` CRUD): `getMcpRegistry`, `upsertMcpServer`, `deleteMcpServer`, `mergeImportMcp(servers)`, `getWorkspaceMcpState`, `setWorkspaceMcpEnabled`, `cacheMcpTools`.

---

## 7. Data Architecture & Database Design

### 7.1 Strategy
Add **migration V7** to the existing `node:sqlite` schema. The global registry is stored in a dedicated table (not the flat `settings` blob) because it is relational (per-workspace fan-out and cached tools). Global master switch + selection strategy live in the existing `settings` table via `AppSettings`.

### 7.2 New tables (SQLite DDL)

```sql
-- Migration V7
CREATE TABLE IF NOT EXISTS mcp_servers (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL UNIQUE,
  description  TEXT NOT NULL DEFAULT '',
  transport    TEXT NOT NULL CHECK (transport IN ('stdio','http')),
  command      TEXT,
  args         TEXT NOT NULL DEFAULT '[]',     -- JSON string[]
  env          TEXT NOT NULL DEFAULT '{}',     -- JSON Record<string,string> (secrets)
  url          TEXT,
  auth_header  TEXT,                            -- secret
  enabled_global INTEGER NOT NULL DEFAULT 1,
  tools_cache  TEXT NOT NULL DEFAULT '[]',     -- JSON cached tool metadata
  created_at   INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  updated_at   INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS workspace_mcp_state (
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  mcp_server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
  enabled       INTEGER NOT NULL DEFAULT 0,
  updated_at    INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  PRIMARY KEY (workspace_id, mcp_server_id)
);
```

Effective-enabled resolution: `conversationOverride ?? workspace_mcp_state.enabled ?? false`, further gated by `AppSettings.mcpEnabled` and `mcp_servers.enabled_global`.

---

## 8. Security Architecture

| ID | Category | Requirement | Implementation |
|----|----------|-------------|----------------|
| SEC-001 | Arbitrary code execution | stdio MCP spawns local processes — highest risk | Disabled by default; first enable requires an explicit confirm dialog (reuse `electron/connectors/index.ts` approval gate); command shown to user |
| SEC-002 | Network egress | HTTP/SSE servers reach remote endpoints | URL validated; user-entered only; per-server enable; surfaced in topology |
| SEC-003 | Tool execution consent | Tools may mutate state | Tool-call loop shows each call in the trace; optional "ask before tool call" setting; max-iteration cap (NFR-004) |
| SEC-004 | Secret management | `env` values and `authHeader` are secrets | Never logged; **redacted on export by default** with an opt-in "include secrets"; stored locally only |
| SEC-005 | Input validation | Registry + import payloads | Schema-validate on save/import; reject unknown transports; dedupe by `name` |
| SEC-006 | Process isolation | Renderer stays sandboxed | All MCP I/O via main-process IPC; `contextIsolation: true` preserved |

---

## 9. Deployment & Migration

- **Packaging:** No new packaging steps; ships within the existing Electron app. Add `@modelcontextprotocol/sdk` to `dependencies` (ESM-compatible).
- **DB migration:** Bump `schema_version` 6 → 7, creating the two new tables idempotently (consistent with existing `CREATE TABLE IF NOT EXISTS` migrations).
- **Backward compatibility:** With `AppSettings.mcpEnabled = false` (default), the app behaves exactly as today.
- **Rollout:** Ship registry + viz + per-workspace persistence first; enable the real tool-call loop behind the master switch once provider tool-calling adapters are verified.

---

## 10. Risks & Mitigation

| ID | Risk | Likelihood | Impact | Mitigation |
|----|------|------------|--------|------------|
| RSK-001 | Malicious/over-privileged stdio server runs arbitrary commands | Medium | Critical | Default-off, explicit approval, command display, per-workspace scoping (SEC-001) |
| RSK-002 | Provider lacks tool/function-calling parity, breaking the loop | Medium | High | Capability check per provider; degrade to no-tools with notice (NFR-010); phase loop behind master switch |
| RSK-003 | Infinite or runaway tool-call loops / cost blowups | Medium | High | Max-iteration cap (NFR-004); per-turn token/cost accounting reuses existing budget banners |
| RSK-004 | Orphaned child processes / socket leaks | Medium | Medium | Centralized lifecycle in MCP Manager; teardown on disable/quit (NFR-006) |
| RSK-005 | Secret leakage via export/logs | Low | High | Redaction-by-default on export; logging filters (SEC-004) |
| RSK-006 | Mermaid re-render churn with many servers | Low | Low | Debounce status events; cap animated nodes; reuse memoized render path |

---

## 11. Entity Relationship Diagram

```mermaid
erDiagram
  WORKSPACES ||--o{ WORKSPACE_MCP_STATE : "scopes"
  MCP_SERVERS ||--o{ WORKSPACE_MCP_STATE : "toggled in"
  WORKSPACES ||--o{ WORKSPACE_FILES : "owns"
  CONVERSATIONS }o--|| WORKSPACES : "belongs to (nullable)"

  MCP_SERVERS {
    text id PK
    text name UK
    text description
    text transport "stdio|http"
    text command
    text args "JSON[]"
    text env "JSON (secret)"
    text url
    text auth_header "secret"
    int  enabled_global
    text tools_cache "JSON"
    int  created_at
    int  updated_at
  }
  WORKSPACE_MCP_STATE {
    text workspace_id PK,FK
    text mcp_server_id PK,FK
    int  enabled
    int  updated_at
  }
  WORKSPACES {
    text id PK
    text name
    text path UK
  }
```

---

## 12. Appendix

### 12.1 Requirement → Source Traceability

| User Request | Functional Requirements |
|--------------|--------------------------|
| #1 MCP tab: viz + grid + modal | FR-001, FR-002, FR-003, FR-004, FR-005 |
| #2 Export / Import (merge new) | FR-006, FR-007 |
| #3 Rules-engine + route-process impact | FR-008, FR-009, FR-010, FR-011, FR-012, FR-013, FR-014 |
| #4 Chat: smaller attach + MCP "+" | FR-015, FR-016 |
| #5 Workspace-level persistence + split page | FR-017, FR-018, FR-019 |

### 12.2 Reuse Map (existing → new)

| Existing asset | Reused for |
|----------------|------------|
| `get/setConnectorConfig` ([`electron/db.ts`](../electron/db.ts)) | MCP registry CRUD shape |
| `electron/connectors/index.ts` approval gate | stdio enable confirmation (SEC-001) |
| `decideConnectors` ([`src/lib/router.ts`](../src/lib/router.ts)) | `decideMcp` shape + trace plumbing |
| `RouteVizView` STAGES / connector node | MCP "select" node (FR-013) |
| `.attach-panel` styling ([`src/styles/chat.css`](../src/styles/chat.css)) | MCP "+" popover (FR-016) |
| `workspace_files.enabled` + `Toggle` | Per-workspace MCP toggles (FR-017/018) |
| `onProxyEvent`/`onToken` event pattern | `onMcpEvent` status/tool events |
| `MermaidDiagram` render path | Topology viz (FR-002) |

### 12.3 Open Items for Product Confirmation
- Auto-selection heuristic weighting for `decideMcp` (tool-name vs. description vs. keyword) — tune post-prototype.
- Whether to add an explicit "ask before each tool call" default (SEC-003) or rely on the iteration cap + trace.
- Export secret policy default (currently: redact unless "include secrets" checked).

### 12.4 Delivery
On approval: (1) generate `docs/SRS006-MCP.md` (this content). Optionally follow-up: export `.docx`, generate an OpenAPI/JSON-schema for the import/export file, or expand any section into implementation tickets.
