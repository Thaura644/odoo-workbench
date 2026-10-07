# Workbench for Odoo

**One Chrome MV3 extension, five independent modules.** Users install one shell and enable only the modules they need — each module has its own settings, storage namespace, and tier gating. Shared platform services (Odoo context engine, RPC client, AI gateway, redaction, module registry) are common, so there is one installation, one context layer, one billing surface, and one AI engine.

| Module | Tier | Status |
| --- | --- | --- |
| Demo Flow & Presentation Dock | Starter | Built (Release 2): recorder, guided replay, safety rail, scenarios, tab duplication |
| DataGuard & Developer Inspector | Starter | Built (Release 3): Debug Watch (CDP), issue detectors, offline/AI diagnosis |
| FastApprove & Executive Portal | Business | Registered — pending Release 6 |
| ContextSync & Lead Collector | Business | Registered — pending Release 5 |
| MicroLog & Task Companion | Business | Built: context-aware timer (survives worker restarts), daily/weekly summary, push to Odoo timesheets |

## Quick start

```bash
npm install
npm run dev
npm run build
npm test
npm run package   # typecheck + tests + prod build (no sourcemaps) -> release/*.zip
```

## Billing (Whop)

Paid tiers are unlocked with a Whop software license key:

1. In Whop, create a product with the **Software Licensing** experience and Pro ($9/mo) and Team ($99/mo) plans (Team maps to the internal `business` tier).
2. Deploy `server/` to Vercel (`cd server && vercel --prod`) with env vars:
   `WHOP_API_KEY` (Account API key with `member:basic:read`), `WHOP_PRO_IDS`, `WHOP_BUSINESS_IDS`
   (comma-separated `plan_`/`prod_` ids). This also serves `/privacy`.
3. Build the extension with `VITE_LICENSE_VERIFY_URL=https://<app>.vercel.app/api/verify`,
   `VITE_WHOP_CHECKOUT_URL=<your Whop product page>` (defaults live in `src/config/billing.ts`).

4. **Team workspace** (`server/api/team.ts`: shared demo library and workspaces, usage dashboard, admin rules):
   add Upstash Redis from the Vercel Marketplace to the server project. It sets `KV_REST_API_URL` and
   `KV_REST_API_TOKEN`; without them the Team tab reports that the workspace isn't set up. Override the
   endpoint with `VITE_TEAM_API_URL` when building the extension.
5. **Yearly plans** (optional): create them in Whop, then build with `VITE_WHOP_PRO_ANNUAL_CHECKOUT_URL` and
   `VITE_WHOP_TEAM_ANNUAL_CHECKOUT_URL`, and fill `YEARLY` in `server/public/index.html`. The yearly option stays
   hidden until both are set.

The Whop API key never ships in the extension; `server/api/verify.ts` validates the key via
`GET https://api.whop.com/api/v1/memberships/{license_key}`. The extension caches results for 24h with a 7-day offline grace.

## Architecture

- Background worker: thin Chrome wiring over a framework-neutral `MessageRouter` (validation, entitlements, persistence)
- Content script: DOM observation and page context capture
- Dock: in-page floating controls for debugging, recording, and opening the side panel
- Side panel: **Dev section** (Debug Watch review: totals, issues, network timeline), AI diagnosis, Pro cards
- Debug Watch: `chrome.debugger` (CDP) engine per tab — network, console, DOM and performance watchers with bounded buffers and severity-ranked issue detectors (slow RPC, failed requests, long tasks, low FPS, DOM bloat, large payloads, console errors, repeated endpoints)
- RPC layer: same-origin Odoo JSON-RPC client with redaction safeguards

## Browsers

The same `release/*.zip` runs on Chrome 116+, Microsoft Edge and Brave (all Chromium, all support
`chrome.sidePanel` and `chrome.debugger`). Edge Add-ons needs its own listing; upload the same zip. Firefox is out
of scope: it has no `chrome.debugger`, which Debug Watch depends on.

## Free vs Pro

| Free | Pro |
| --- | --- |
| Debug Watch & performance review | **Peak Performance**: live score, leak detection, reclaim actions |
| Offline smart summary of snapshots | AI diagnosis via configurable gateway |
| Demo recording, guided replay | Persistent multi-tab workspaces, scenario export |

## Debug mode

Click the ⚙ dock nugget (drag it anywhere; Esc collapses), then **🐞 Debug**, or press Alt+Shift+D (or use the popup / side panel) to attach Debug Watch to the active Odoo tab.
Chrome shows its standard "started debugging" banner while attached; detaching or closing the tab ends the
session safely. Snapshots are stored locally (`chrome.storage.local`, bounded history of 20) with URLs and
text redacted. Diagnosing a snapshot works offline for free; connecting an HTTPS AI gateway (Pro) sends a
minimized, redacted payload only.

## Notes

This project is designed for Odoo 16/17/18-compatible observation-first workflows. It never stores cookies or passwords and requires explicit user confirmation for writes.
