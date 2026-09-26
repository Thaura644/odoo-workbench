# Chrome Web Store listing: Workbench for Odoo

## Summary (132 chars max)
Debug, demo and time-track inside the Odoo web client: performance watch, guided demo replay and one-click timesheets.

## Category
Developer Tools

## Description
Workbench for Odoo is the toolbox Odoo developers, consultants and presales teams wished the web client had.

🔍 FIELD INSPECTOR (Free)
• Hover any field, column or button to see its technical name, and click to copy it
• See the model, record ID, XML ID and who last edited the record, with no developer mode needed
• One-click developer mode: off / on / with assets

🐞 DEBUG WATCH (Free)
• One click attaches a performance watch to your Odoo tab
• Finds slow RPCs, failed requests, console errors, long tasks, low FPS, DOM bloat and oversized payloads
• A severity-ranked issue list plus an offline smart summary

🎬 DEMO FLOW (Free)
• Record a demo path, then replay it step by step with on-screen highlights
• Duplicate tabs and keep a safety rail against the wrong database

⏱ TIME TRACKING (Free · Team pushes to Odoo)
• A timer that knows which task or record you're on
• Daily summaries for free; Team pushes your day to Odoo timesheets in one click

⭐ PLANS: Free $0 · Pro $6/mo · Team $20/mo (up to 5 people) · Enterprise: custom
PRO
• Peak Performance live score and leak detection
• AI diagnosis through your own gateway (redacted)
• Workspaces and scenario export

Floating dock: a small draggable button on Odoo pages. Shortcuts: Alt+Shift+O (panel), Alt+Shift+D (debug).

Works with Odoo 16, 17 and 18 (Online, Odoo.sh, self-hosted). Local-first: no cookies or passwords are ever stored.
Not affiliated with or endorsed by Odoo S.A.

## Single purpose
A developer and productivity companion for the Odoo web client: inspect performance, run demos and track time on Odoo pages.

## Permission justifications
Install-time permissions are minimal. Everything that touches a website is **optional and requested in context**.

- **storage:** saves demos, snapshots, time entries and settings locally.
- **sidePanel:** the main UI.
- **scripting:**
  - Registers Workbench's bundled content script only on the Odoo sites the user allowed.
  - Reads the Odoo web client's own state (current model, record ID, version) for the side panel.
  - No remote code.
- **activeTab:** lets the toolbar popup see which site the user is on, so it can offer "Allow Workbench on this site".
- **Host access to odoo-workbench.vercel.app (share page only):** detects the extension on shared-demo pages and imports a demo when the user clicks "Open in Odoo".
- **Optional host permissions (`https://*/*`, `http://*/*`):**
  - Odoo is self-hosted on arbitrary domains, so the site list can't be fixed in advance.
  - Nothing is granted at install. The user clicks "Allow on <site>" in the popup, and Chrome asks for that single origin.
- **Optional `debugger`:**
  - Requested only the first time the user starts a performance check.
  - Enables the read-only CDP domains Network, Runtime and Performance on that one tab, to measure request timings, console errors and rendering performance.
  - Response bodies are never fetched.
  - Chrome shows its standard debugging banner, and the check detaches on stop or when the tab closes.
- **Remote code:** none. All code is bundled.

## Data usage disclosures (tick in dashboard)
- Collected: **Authentication information** (license key, used only for license validation).
- Certify: not sold; not used for unrelated purposes; not used for creditworthiness.
- Privacy policy URL: https://odoo-workbench.vercel.app/privacy

## Assets checklist
- [ ] Icon 128×128 (public/icons/128.png)
- [ ] 1–5 screenshots, 1280×800: dock on an Odoo form, Debug Watch issues, demo replay, MicroLog summary, Plan section
- [ ] Small promo tile 440×280
