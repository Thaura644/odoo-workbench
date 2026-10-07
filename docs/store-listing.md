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
• Keep each Odoo instance's tabs together in one named tab group (asks first)

⏱ TIME TRACKING (Free · Team pushes to Odoo)
• A timer that knows which task or record you're on
• Daily summaries for free; Team pushes your day to Odoo timesheets in one click

⭐ PLANS: Free $0 · Pro $6/mo · Team $20/mo (up to 5 people) · Enterprise: custom
PRO
• Peak Performance live score and leak detection
• AI diagnosis through your own gateway (redacted)
• Workspaces: save a window's tabs and reopen them in one click
• Export a performance report (Markdown or JSON) to send to a colleague or client
TEAM
• Shared demo library and workspaces
• Usage dashboard: hours tracked and performance findings per person (totals only, opt-out)
• Admin rules: protected databases demos never replay on, AI on/off, seat management

Floating dock: a small draggable button on Odoo pages. Shortcuts: Alt+Shift+O (panel), Alt+Shift+D (debug).

Works with Odoo 16, 17, 18, 19 and 20 (Online, Odoo.sh, self-hosted). Local-first: no cookies or passwords are ever stored.
Not affiliated with or endorsed by Odoo S.A.

## Single purpose
A developer and productivity companion for the Odoo web client: inspect performance, run demos and track time on Odoo pages.

## Permission justifications
Workbench needs host access so it works on any self-hosted Odoo without per-site setup. Only a tiny Odoo detector runs on general pages. The `debugger` permission is only attached while the user runs a performance check (Chrome doesn't allow `debugger` as an optional permission).

- **storage:** saves demos, snapshots, time entries and settings locally.
- **sidePanel:** the main UI.
- **tabGroups:** names and colours the tab group that keeps one Odoo instance's tabs together. Groups are only created after the user agrees, and only tabs of that instance are moved.
- **scripting:**
  - Registers a ~1 KB detector that only checks for the Odoo web client's DOM markers, then injects Workbench's bundled content script into tabs where Odoo was found.
  - Reads the Odoo web client's own state (current model, record ID, version) for the side panel.
  - No remote code.
- **Host access to odoo-workbench.vercel.app (share page only):** detects the extension on shared-demo pages and imports a demo when the user clicks "Open in Odoo".
- **Host permissions (`https://*/*`, `http://*/*`):**
  - Odoo is self-hosted on arbitrary domains, so the site list can't be fixed in advance.
  - On non-Odoo pages only the detector runs; it reads no page content and sends nothing anywhere.
  - On the first visit to a new Odoo instance, Workbench shows a notice with "Not on this site" to switch it off there. Users can also restrict site access in Chrome's extension settings.
- **`debugger`:**
  - Attached only when the user starts a performance check, on that one tab. It can't be optional: Chrome refuses `debugger` in `optional_permissions`.
  - Enables the read-only CDP domains Network, Runtime and Performance on that one tab, to measure request timings, console errors and rendering performance.
  - Response bodies are never fetched.
  - Chrome shows its standard debugging banner, and the check detaches on stop or when the tab closes.
- **Remote code:** none. All code is bundled.

## Data usage disclosures (tick in dashboard)
- Collected: **Authentication information** (license key, used only for license validation).
- Collected (Team plan only, when the Team tab is used): **Personally identifiable information** (the display name a member types) and **User activity** (daily totals: minutes tracked, performance checks run, issues found). Also **Website content** for demos and workspaces a member explicitly shares with their team (redacted steps and tab addresses).
- Certify: not sold; not used for unrelated purposes; not used for creditworthiness.
- Privacy policy URL: https://odoo-workbench.vercel.app/privacy
- Support email: thauram@proton.me · Support/donations: https://buymeacoffee.com/thaura

## Assets checklist
- [x] Icon 128×128 (public/icons/128.png, from `node scripts/build-logo.mjs`)
- [ ] 1–5 screenshots, 1280×800: dock on an Odoo form, Debug Watch issues, demo replay, MicroLog summary, Plan section
- [ ] Small promo tile 440×280
