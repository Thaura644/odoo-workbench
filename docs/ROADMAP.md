# Workbench for Odoo: Roadmap

Saved 2026-09-26 after the 1.0.0 launch prep. Ordered by impact.

## Launch checklist (owner actions)
- [ ] Whop: add the **Software Licensing** app to the *Odoo Workbench* product (buyers need license keys).
- [ ] Whop: make one real $6 test purchase → paste key in Plan tab → confirm Pro unlocks and Team seats count (`owb_seats` in membership metadata).
- [ ] Whop: rotate the API key (it was pasted in chat). The new key needs `member:basic:read`, `member:email:read` and **`member:manage`** (for Team seats). Update it with `cd server && vercel env rm WHOP_API_KEY production && vercel env add WHOP_API_KEY production`, then `vercel deploy --prod`.
- [ ] Whop: remove the free one-time "Join" plan if unwanted.
- [ ] Chrome Web Store: developer account, upload `release/workbench-for-odoo-<version>.zip`, paste text from `docs/store-listing.md`, privacy URL `https://odoo-workbench.vercel.app/privacy`, screenshots from `docs/store-assets/`.
- [x] Replace `<your support email>` in `docs/privacy.md` and `server/public/privacy.html`.
- [ ] Manual QA on a real Odoo test DB: performance check (attach/stop/results, incl. the one-time debugger permission prompt), MicroLog push to timesheets, "Allow on <site>" from the toolbar popup on a fresh profile.
- [ ] Store screenshots (1280×800, sample data only): log in to a demo-data database in the test Chromium (`OWB_CDP_PORT=9333 npm run try -- --restart`), then ask Claude to capture them. Planned set: (1) field inspector + Home tab, (2) coach card + Demo tab, (3) share page, (4) dock Debug menu + Debug tab, (5) Plan tab. Plus a 440×280 promo tile.

## Next release: headline feature
### 1. "Report a bug" mode
Record steps like a demo **plus** the Odoo errors, failed RPCs and console errors Debug Watch already captures, then share as one link. The client reproduces their problem, sends the link, and the consultant replays it with the evidence attached. Reuses: `demoRecorder`, `debugWatch` issue detectors, `shareCodec`, share page.

## Improvements
### 2. Short share links
Store shared demos under a short id (`/s/k7x2`) in Vercel Blob/KV. Fixes long links breaking in WhatsApp/email and enables "your demo was opened N times", which is a reason to upgrade. Keep fragment links as the privacy-first option.

### 3. Built-in AI for Pro
Today AI needs the user's own gateway, which almost nobody has. Proxy through our server (Claude API, metered per license):
- Generate the talk-track for a recorded demo.
- Explain a Debug Watch issue / Odoo traceback.
- Summarise the day for timesheets (MicroLog).

### 4. Replay robustness
- Parameterise recorded values ("Kamiti golas" → "type any product name").
- Wait for slow screens before saying "can't see it".
- Handle dialogs and many2one "Create…/Search more…".
- Optional "auto-play" mode for unattended walkthroughs.

### 5. Opt-in anonymous usage counts
Installs, demos recorded, shares, replays, upgrades. Privacy-friendly, opt-in, no content. Needed for product decisions.

### 6. Microsoft Edge Add-ons
Same MV3 zip; separate submission at partner.microsoft.com.

### 7. Pricing
- Annual plans: Pro ~$60/yr, Team ~$200/yr.
- Consider capping Pro at 2 devices (`WHOP_PRO_SEATS=2` on Vercel; no extension change needed).

## Done in 1.0.0 prep (2026-09-26)
- Git repository + baseline commit.
- Least-privilege permissions: optional per-site host access ("Allow on <site>"), optional `debugger`, no `tabs`; content script registered only for allowed sites; not exposed as a web-accessible resource.
- Recording state broadcast to all tabs (dock no longer stuck on "Stop"); duplicate-save guard; slow-screen navigation merge.

## Later
- FastApprove (approval inbox) and ContextSync (lead capture) modules: registered but not built.
- Team shared demo library (needs a backend + auth).
- Firefox port (MV3 differences: side panel → sidebar_action).
