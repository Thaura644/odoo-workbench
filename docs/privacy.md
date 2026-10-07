# Workbench for Odoo: Privacy Policy

_Last updated: 2026-10-07_

Workbench for Odoo ("the extension") is a developer and productivity companion for the Odoo web client.

## What stays on your device
- Debug Watch snapshots, demo scenarios, MicroLog time entries and settings are stored **locally** in your browser (`chrome.storage`). They are never uploaded by us, except items you choose to share with your Team (below).
- Network URLs, console text and descriptions are passed through redaction (emails, tokens, phone numbers, VAT-like numbers) before they are stored.
- The extension **never reads or stores cookies, passwords or session tokens**. Odoo requests use your existing browser session on the same Odoo site you are viewing.

## What leaves your device, and only when you act
- **Odoo writes:** when you push a MicroLog timesheet, the extension creates `account.analytic.line` records in *your* Odoo database, using your own session and access rights.
- **License check (paid plans):** your Whop license key is sent to our verification endpoint, which checks it with Whop. We don't log or store the key and keep no profile of you. Payments are processed by Whop under [Whop's privacy policy](https://whop.com/privacy/).
- **Team workspace (Team plan only):** when you use the Team tab, our server stores, for your team only: the display name you choose, an anonymous per-browser id (hashed, never shown to teammates), demos and workspaces you explicitly *share* (demo steps and tab addresses, already redacted), your team's rules, and, unless you switch it off, daily totals (minutes tracked, billable minutes, number of performance checks and issues found). Totals never include record names, descriptions or customer data. Daily totals are deleted after 40 days; shared items stay until a teammate or the admin deletes them. Data is held by our database provider (Upstash, via Vercel) and accessed only to run the Team features.
- **AI features (optional, Pro):** these are sent only to an HTTPS AI gateway **you configure**. Payloads are minimized and redacted before they are sent.

## What we don't do
No analytics, no tracking, no advertising, no selling or transferring data to third parties, and no use of data for creditworthiness or lending.

## Permissions
- **Websites (`https://*/*`, `http://*/*`):** a tiny check looks for the Odoo web client on the pages you open. It reads nothing else, and Workbench starts only on Odoo pages. The first time it meets a new Odoo instance it tells you, and you can turn it off for that site ("Not on this site"). You can also limit site access in Chrome's extension settings.
- **`debugger`:** used only while you run a performance check, on that one tab. Chrome lists it at install time (it can't be requested later). It reads network timing, console errors and performance metrics on that tab, and Chrome shows its "debugging" banner while it's active.
- **`sidePanel` and `scripting`:** show page context (model, record ID, Odoo version) in the side panel.
- **`storage`:** holds your data locally.
- **`tabGroups`:** groups tabs of the same Odoo site together when you agree. Tab addresses are compared in your browser and never sent anywhere.

## Contact
Questions or deletion requests: [thauram@proton.me](mailto:thauram@proton.me). Team data is deleted on request. To delete all local data, remove the extension.
