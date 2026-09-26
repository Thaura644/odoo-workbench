# Odoo Workbench — Implementation Specification

## Product decision

Build one installable MV3 shell, **Odoo Workbench**, with independently enabled modules. The first release is **Demo Flow & Presentation Dock** for presales engineers, solution architects, and consultants: *flawless live client demos without broken state*. The second module is DataGuard/Dev Inspector because it shares the same Odoo context and creates a strong developer acquisition loop. FastApprove, ContextSync, and MicroLog become optional capability packages with no cross-module global state.

This is a browser companion, not an Odoo replacement. It must respect the logged-in user's Odoo ACLs, never store passwords or session cookies, and make every write explicit.

## 1. System architecture & Odoo interoperability

```mermaid
flowchart LR
  Odoo[Odoo Web Client] --> CS[Content script]
  CS --> Bridge[Page bridge: DOM/OWL/RPC observations]
  CS <--> SW[MV3 service worker]
  SW <--> Store[(chrome.storage.local/session)]
  SW --> AI[Optional AI gateway]
  SW <--> UI[Side panel / popup]
  SW --> OdooRPC[Odoo JSON-RPC]
```

Stack: TypeScript, Vite + CRXJS, React for extension surfaces, Tailwind compiled into the extension bundle, and a Shadow DOM custom element for the in-page dock. Use Zustand (or a small typed reducer) only in extension pages; content scripts communicate through typed messages. Keep the core module registry framework-neutral so React can later be replaced by Svelte.

Odoo compatibility is deliberately observation-first. The page bridge can inspect `window.odoo`, OWL component DOM, URL hash state, inputs, buttons, and network events, but it must not depend on private OWL class names. Prefer stable selectors (`data-oe-model`, `name`, `aria-label`, `o_field_*`) and feature-detect version differences across 16/17/18. Odoo's web client uses JSON-RPC and model methods exposed through `call_kw`; the extension should call only models/methods the current user can access.

Use `chrome.storage.local` for named scenarios, annotations, module settings, and redacted event logs. Use `chrome.storage.session` for the active recording/replay cursor, current tab context, and ephemeral tokens. Chrome extension storage is shared by extension pages, but content scripts must message the worker rather than assuming page `localStorage` is extension storage.

Security: request only `storage`, `tabs`, `activeTab`, `sidePanel`, and `scripting`; use narrowly scoped host permissions where possible. Never request `<all_urls>` in the store build. Odoo requests run from the content/page context with the current browser session (`credentials: include`) or through an approved same-origin bridge. Do not read or persist cookies. CSRF values are treated as opaque, memory-only data and are obtained from the page's Odoo bootstrap/context where available. AI calls go through the worker to a configurable HTTPS gateway; redact names, emails, prices, VAT numbers, and tokens by default.

### Research and validation basis

Chrome MV3 requires packaged code rather than remotely hosted executable code; the Side Panel API is designed for persistent, tab-aware UI; cross-origin extension requests require host permissions. Odoo 18 documents JSON-RPC external calls and Odoo 17/18 documents the OWL web framework. These constraints favor a local-first, permission-minimal shell with an optional side panel and a small same-origin RPC adapter. Sources: [Chrome Manifest](https://developer.chrome.com/docs/extensions/reference/manifest), [Side Panel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel), [MV3](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3), [storage](https://developer.chrome.com/docs/extensions/reference/api/storage), [network requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests), [Odoo JSON-RPC](https://www.odoo.com/documentation/18.0/developer/reference/external_api.html), [Odoo framework](https://www.odoo.com/documentation/17.0/zh_CN/developer/reference/frontend/framework_overview.html).

## 2. Project directory

```text
odoo-workbench/
├─ manifest.json
├─ package.json
├─ vite.config.ts
├─ src/
│  ├─ background/serviceWorker.ts
│  ├─ content/contentScript.ts
│  ├─ content/pageBridge.ts
│  ├─ ui/sidepanel/{index.html,main.tsx,App.tsx}
│  ├─ ui/popup/{index.html,main.tsx}
│  ├─ dock/floatingDock.ts
│  ├─ modules/demo/demoEngine.ts
│  ├─ modules/inspector/devInspector.ts
│  ├─ rpc/odooRpcClient.ts
│  ├─ messaging/protocol.ts
│  ├─ storage/repository.ts
│  ├─ security/redaction.ts
│  └─ styles/tailwind.css
├─ public/icons/
├─ tests/{rpc,recording,selectors}/
└─ docs/threat-model.md
```

## 3. Components and feature tiers

Free: FAB, side panel, current database/model display, quick navigation, one-tab duplication, basic event recording (click, route, safe field metadata), local scenario save, guided replay, technical-name hover inspector, and validation warnings. Free recording excludes raw secrets and limits scenario count/size.

Pro: persistent multi-tab demo workspaces, scenario versioning, deterministic replay checkpoints, anonymization, presenter callouts, synchronized tabs, reusable data fixtures, RPC timeline, field metadata explorer, paste-to-grid preview/undo, AI-generated demo narration and field mapping, team sync through an optional encrypted backend, and policy controls for AI redaction.

Event flow: content script observes a user event -> normalizer converts it to a semantic step -> redactor removes sensitive values -> worker assigns sequence/idempotency key -> repository persists locally -> side panel renders state. Replay reverses this: worker loads scenario -> content script resolves a selector/semantic target -> dock highlights -> user confirms or automation fills safe fixture -> verifier checks route/model/record before advancing.

Messaging uses discriminated unions: `CONTENT_CONTEXT`, `RECORD_START`, `STEP_CAPTURED`, `REPLAY_NEXT`, `RPC_REQUEST`, `RPC_RESULT`, `OPEN_SIDE_PANEL`, and `ERROR`. Never pass arbitrary objects between scripts; validate every message at the worker boundary.

### Additional ideas worth validating

1. **Demo health check**: before a call, test required menus, records, images, currencies, and sample data.
2. **Presenter safety rail**: warn when the active database, company, or user differs from the scenario baseline.
3. **Scenario fixture pack**: export/import redacted JSON, not cookies or database dumps.
4. **Explain mode**: generate a client-safe narrative from approved labels only.
5. **Odoo version adapter telemetry**: locally count selector fallbacks to prioritize compatibility work.
6. **Consultant handoff**: create a short scenario report with route, models, and required demo data.

Validate with 8–12 Odoo partners/presales users: measure setup time, replay completion rate, wrong-database incidents, and time-to-recover from a broken demo. Do not equate extension installs with product-market fit; a successful pilot should show at least 80% scenario completion without manual recovery and a material reduction in preparation time.

## 4. RPC and integration layer

Use `/web/session/get_session_info` for a same-origin session probe, `/web/dataset/call_kw/<model>/<method>` for model calls, and JSON-RPC envelopes with an incrementing request id. For Odoo Online and Odoo.sh, the browser session remains the source of authentication. For self-hosted deployments with restrictive CSP/CORS, fall back to a content-script same-origin fetch or an administrator-installed Odoo bridge module. Do not implement password authentication in the extension; if a server-side integration is required, use OAuth/device linking and short-lived encrypted tokens.

Model inspection uses `ir.model.fields` with `search_read` and a bounded field list. Writes require a confirmation UI, ACL error surfacing, and a read-back where possible. A 401/403/redirect triggers `SESSION_REQUIRED`; a JSON-RPC fault is preserved as a typed `OdooRpcError`.

## 5. Roadmap

**Phase 1 — Boilerplate (3–5 days):** Vite/CRXJS, TypeScript strict mode, MV3 manifest, React side panel, lint/test/build, module registry, CSP-safe bundled assets.

**Phase 2 — Session/RPC (4–6 days):** same-origin probe, JSON-RPC client, typed faults, URL/database parser, Odoo 16/17/18 fixture tests, redaction and permission review.

**Phase 3 — Dock (3–5 days):** Shadow DOM host, draggable FAB, keyboard escape, route context, side-panel opening, dark/light themes, no CSS leakage.

**Phase 4 — Demo engine (8–12 days):** semantic recorder, safe value policy, scenario schema, local persistence, guided replay, checkpoint verifier, tab cloning and anonymizer.

**Phase 5 — Pro/AI (8–15 days):** gateway contract, structured outputs, prompt-injection defenses, redaction policy, AI narration/field mapping, RPC timeline, export/import, billing entitlement checks.

**Phase 6 — Release (5–8 days):** bundle-size and storage quotas, crash-safe migrations, Chrome Web Store privacy disclosure, permission minimization, accessibility, performance profiling, manual Odoo 16/17/18 matrix, security review, and staged rollout.

## 6. Production-ready code snippets

### `manifest.json`

```json
{
  "manifest_version": 3,
  "name": "Odoo Workbench",
  "version": "0.1.0",
  "description": "Demo Flow and developer tools for Odoo Web Client.",
  "action": { "default_title": "Open Odoo Workbench" },
  "background": { "service_worker": "src/background/serviceWorker.js", "type": "module" },
  "side_panel": { "default_path": "src/ui/sidepanel/index.html" },
  "permissions": ["activeTab", "storage", "tabs", "sidePanel", "scripting"],
  "host_permissions": ["https://*/web/*", "http://localhost/*", "http://127.0.0.1/*"],
  "content_scripts": [{
    "matches": ["https://*/web/*", "http://localhost/*", "http://127.0.0.1/*"],
    "js": ["src/content/contentScript.js"], "run_at": "document_idle"
  }],
  "web_accessible_resources": [{ "resources": ["assets/*"], "matches": ["https://*/web/*", "http://localhost/*"] }],
  "icons": { "16": "icons/16.png", "48": "icons/48.png", "128": "icons/128.png" }
}
```

### `src/rpc/odooRpcClient.ts`

```ts
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type RpcFault = { code?: number; message?: string; data?: { name?: string; debug?: string } };
export class OdooRpcError extends Error { constructor(public readonly fault: RpcFault) { super(fault.message ?? "Odoo RPC failed"); } }

export type CallKwArgs = { args?: Json[]; kwargs?: Record<string, Json> };
export class OdooRpcClient {
  constructor(private readonly origin: string, private readonly fetcher: typeof fetch = fetch) {}
  private async request<T>(path: string, params: Record<string, Json>): Promise<T> {
    const response = await this.fetcher(new URL(path, this.origin), {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "call", params, id: crypto.randomUUID() })
    });
    if (!response.ok) throw new OdooRpcError({ code: response.status, message: `HTTP ${response.status}` });
    const body = await response.json() as { result?: T; error?: RpcFault };
    if (body.error) throw new OdooRpcError(body.error);
    if (!("result" in body)) throw new OdooRpcError({ message: "Malformed JSON-RPC response" });
    return body.result as T;
  }
  sessionInfo() { return this.request<{ uid: number; db: string; server_version: string }>("/web/session/get_session_info", {}); }
  callKw<T>(model: string, method: string, args: Json[] = [], kwargs: Record<string, Json> = {}) {
    return this.request<T>(`/web/dataset/call_kw/${encodeURIComponent(model)}/${encodeURIComponent(method)}`, { model, method, args, kwargs });
  }
  searchRead(model: string, domain: Json[] = [], fields: string[] = [], limit = 80) {
    return this.callKw<Array<Record<string, Json>>>(model, "search_read", [domain], { fields, limit });
  }
  inspectFields(model: string) {
    return this.searchRead("ir.model.fields", [["model", "=", model]], ["name", "field_description", "ttype", "relation", "required", "readonly", "selection"], 500);
  }
  write(model: string, ids: number[], values: Record<string, Json>) {
    return this.callKw<boolean>(model, "write", [ids, values]);
  }
}
```

### `src/dock/floatingDock.ts`

```ts
export type DockCallbacks = { onRecord: () => void; onOpen: () => void };
export function mountFloatingDock(callbacks: DockCallbacks): () => void {
  const host = document.createElement("odoo-workbench-dock"); host.style.cssText = "all:initial;position:fixed;z-index:2147483647;right:20px;bottom:20px";
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style"); style.textContent = `button{border:0;border-radius:999px;background:#714b67;color:white;padding:12px 16px;font:600 13px system-ui;box-shadow:0 4px 18px #0004;cursor:pointer}button+button{margin-left:6px}`;
  const open = document.createElement("button"); open.textContent = "Workbench"; open.title = "Open Odoo Workbench";
  const record = document.createElement("button"); record.textContent = "●"; record.title = "Record demo step";
  open.onclick = callbacks.onOpen; record.onclick = callbacks.onRecord; shadow.append(style, open, record); document.documentElement.append(host);
  return () => host.remove();
}
```

### `src/modules/demo/demoEngine.ts`

```ts
export type DemoStep = { id: string; kind: "click" | "input" | "route"; selector?: string; value?: string; route?: string; label?: string; at: number };
export type DemoScenario = { id: string; title: string; version: 1; createdAt: number; steps: DemoStep[] };
const key = "demo.scenarios";
const safe = (value: string) => value.length > 200 ? value.slice(0, 200) : value;
export class DemoEngine {
  private recording?: DemoScenario;
  async start(title: string) { this.recording = { id: crypto.randomUUID(), title: safe(title), version: 1, createdAt: Date.now(), steps: [] }; await chrome.storage.session.set({ recording: this.recording }); }
  async capture(step: Omit<DemoStep, "id" | "at">) { if (!this.recording) return; this.recording.steps.push({ ...step, id: crypto.randomUUID(), at: Date.now(), value: step.value ? safe(step.value) : undefined }); await chrome.storage.session.set({ recording: this.recording }); }
  async stop(): Promise<DemoScenario | undefined> { const result = this.recording; this.recording = undefined; await chrome.storage.session.remove("recording"); if (!result) return; const old = (await chrome.storage.local.get(key))[key] as DemoScenario[] | undefined; await chrome.storage.local.set({ [key]: [...(old ?? []).slice(-49), result] }); return result; }
  async list() { return ((await chrome.storage.local.get(key))[key] as DemoScenario[] | undefined) ?? []; }
}
```

## Acceptance and operational controls

All writes require a visible confirmation. Replay must stop on route/model mismatch. Every scenario has a schema version and migration function. Add automated tests for storage quota behavior, selector fallback, session expiry, Odoo RPC faults, Shadow DOM mounting, and redaction. The extension must remain useful with AI disabled. Treat remote AI as an optional processor of explicitly approved, minimized context—not as an authority to execute arbitrary Odoo actions.
