# Threat model

## Security goals

- Keep the extension read-only by default and treat all writes as explicit user actions.
- Never persist cookies, sessions, or passwords.
- Redact sensitive identifiers before storing or sending data to AI or logs.
- Limit extension permissions to the minimum required for Odoo browsing.

## Key risks

1. Cross-origin data leakage: Odoo pages may expose user names, emails, and pricing data in the DOM or UI.
2. Unapproved model writes: writes must require explicit confirmation and a read-back check.
3. AI prompt injection: model output is advisory only and cannot be treated as a privileged action.
4. Storage quota exhaustion: scenario data is capped and trimmed to bounded history.
5. Selector drift across Odoo versions: fallback selectors and version checks are required.
6. `chrome.debugger` attach surface: the debugger permission grants CDP access to a tab. Debug Watch only
   enables read-only domains (Network, Runtime, Performance), never fetches response bodies, and detaches on
   first error. Chrome's visible debugging banner cannot be suppressed by design.
7. Snapshot data retention: network/console/perf snapshots are local-only, capped at 20 entries, with URLs
   (query tokens) and console text passed through redaction before persistence.

## Mitigations

- Use `chrome.storage.session` for transient state and `chrome.storage.local` for bounded scenario history.
- Strip sensitive values through redaction before persisting logs or scenario steps.
- Refuse to call Odoo model methods without an explicit user confirmation workflow.
- Enforce safe default results and limit field queries with page-aware selectors.
- Keep the AI integration behind a configurable gateway and do not send raw secrets.

## Validation checklist

- Session expiry handling
- Storage quota enforcement
- Selector fallback testing
- RPC fault handling
- Read-only mode defaults
- Safe export/import flow
- AI redaction policy review
- Debugger attach/detach lifecycle (incl. external detach and attach failures)
- Snapshot redaction (URL query tokens, console text) and bounded history
