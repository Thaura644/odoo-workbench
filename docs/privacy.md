# Workbench for Odoo: Privacy Policy

_Last updated: 2026-09-26_

Workbench for Odoo ("the extension") is a developer and productivity companion for the Odoo web client.

## What stays on your device
- Debug Watch snapshots, demo scenarios, MicroLog time entries and settings are stored **locally** in your browser (`chrome.storage`). They are never uploaded by us.
- Network URLs, console text and descriptions are passed through redaction (emails, tokens, phone numbers, VAT-like numbers) before they are stored.
- The extension **never reads or stores cookies, passwords or session tokens**. Odoo requests use your existing browser session on the same Odoo site you are viewing.

## What leaves your device, and only when you act
- **Odoo writes:** when you push a MicroLog timesheet, the extension creates `account.analytic.line` records in *your* Odoo database, using your own session and access rights.
- **License check (paid plans):** your Whop license key is sent to our verification endpoint, which checks it with Whop. We don't log or store the key and keep no profile of you. Payments are processed by Whop under [Whop's privacy policy](https://whop.com/privacy/).
- **AI features (optional, Pro):** these are sent only to an HTTPS AI gateway **you configure**. Payloads are minimized and redacted before they are sent.

## What we don't do
No analytics, no tracking, no advertising, no selling or transferring data to third parties, and no use of data for creditworthiness or lending.

## Permissions
- **Odoo sites:** Workbench runs only on the sites you explicitly allow ("Allow on <site>"). You can remove a site at any time in Chrome's extension settings.
- **`debugger` (optional):** requested only when you first start a performance check. It reads network timing, console errors and performance metrics on that tab, and Chrome shows its "debugging" banner while it's active.
- **`sidePanel` and `scripting`:** show page context (model, record ID, Odoo version) in the side panel.
- **`storage`:** holds your data locally.

## Contact
Questions or deletion requests: <your support email>. To delete all local data, remove the extension.
