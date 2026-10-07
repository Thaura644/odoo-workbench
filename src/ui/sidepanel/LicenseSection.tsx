import { useEffect, useState } from 'react';
import type { EntitlementSnapshot } from '@/messaging/protocol';
import { BILLING, PRICING } from '@/config/billing';

async function send<T = Record<string, unknown>>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

const TIER_LABEL = { free: 'Free', pro: 'Pro', business: 'Team' } as const;

export function LicenseSection({
  entitlements,
  onChange
}: {
  entitlements: EntitlementSnapshot | undefined;
  onChange: (next: EntitlementSnapshot) => void;
}) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: 'ok' | 'error'; text: string } | undefined>();
  const [seats, setSeats] = useState<{ used: number; limit: number } | undefined>();
  const annualAvailable = Boolean(BILLING.proAnnualCheckoutUrl && BILLING.teamAnnualCheckoutUrl);
  const [yearly, setYearly] = useState(false);
  const plans = yearly && annualAvailable
    ? { pro: { url: BILLING.proAnnualCheckoutUrl, price: PRICING.proAnnual }, team: { url: BILLING.teamAnnualCheckoutUrl, price: PRICING.teamAnnual } }
    : { pro: { url: BILLING.proCheckoutUrl, price: PRICING.pro }, team: { url: BILLING.teamCheckoutUrl, price: PRICING.team } };

  useEffect(() => {
    void send<{ license?: { seats?: { used: number; limit: number } } }>({ type: 'ENTITLEMENTS_GET', timestamp: Date.now() })
      .then((response) => setSeats(response?.license?.seats))
      .catch(() => undefined);
  }, [entitlements?.tier]);
  const tier = entitlements?.tier ?? 'free';
  const licensed = entitlements?.source === 'license';
  const paidFeatures = entitlements?.features.filter((feature) => feature.tier !== 'free') ?? [];

  const apply = async (licenseKey: string) => {
    setBusy(true);
    setStatus(undefined);
    try {
      const response = await send<{ ok: boolean; error?: string; entitlements?: EntitlementSnapshot; license?: { seats?: { used: number; limit: number } } }>({
        type: 'LICENSE_SET',
        licenseKey,
        timestamp: Date.now()
      });
      if (response.entitlements) onChange(response.entitlements);
      setSeats(response.license?.seats);
      if (!response.ok) {
        setStatus({ tone: 'error', text: response.error ?? 'Could not verify the license' });
        return;
      }
      setKey('');
      setStatus({
        tone: 'ok',
        text: licenseKey ? `${TIER_LABEL[response.entitlements?.tier ?? 'pro']} unlocked. Thanks for supporting Workbench!` : 'License removed.'
      });
    } catch {
      setStatus({ tone: 'error', text: 'Could not reach the license service. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-white/10 bg-slate-900 p-4 shadow-soft">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-300">Plan</h2>
        <span
          className={`rounded-full px-2 py-1 text-xs ${
            tier === 'free' ? 'bg-slate-700/60 text-slate-300' : 'bg-emerald-500/20 text-emerald-300'
          }`}
        >
          {TIER_LABEL[tier]}
        </span>
      </div>

      <ul className="space-y-1.5 text-sm">
        {paidFeatures.map((feature) => (
          <li key={feature.key} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-slate-900/60 px-3 py-2">
            <span className="text-slate-300">{feature.label}</span>
            <span className={`shrink-0 text-xs ${feature.enabled ? 'text-emerald-300' : 'text-slate-500'}`}>
              {feature.enabled ? '✓' : `🔒 ${TIER_LABEL[feature.tier]}`}
            </span>
          </li>
        ))}
      </ul>

      {licensed && seats ? (
        <p className="mt-3 text-xs text-slate-400">
          👥 {seats.used} of {seats.limit} {tier === 'business' ? 'team seats' : 'devices'} in use. “Remove key” frees this seat for someone else.
        </p>
      ) : null}
      {licensed ? (
        <div className="mt-3 flex gap-2 text-xs">
          <a href={BILLING.manageUrl} target="_blank" rel="noreferrer" className="flex-1 rounded-lg border border-white/10 px-3 py-2 text-center text-slate-200">
            Manage subscription
          </a>
          <button onClick={() => void apply('')} disabled={busy} className="rounded-lg border border-white/10 px-3 py-2 text-slate-400 disabled:opacity-50">
            Remove key
          </button>
        </div>
      ) : (
        <>
          {annualAvailable ? (
            <div className="mt-3 flex items-center justify-center gap-1 text-[11px]" role="radiogroup" aria-label="Billing period">
              {[false, true].map((option) => (
                <button
                  key={String(option)}
                  role="radio"
                  aria-checked={yearly === option}
                  onClick={() => setYearly(option)}
                  className={`rounded-full px-3 py-1 ${yearly === option ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  {option ? 'Yearly · 2 months free' : 'Monthly'}
                </button>
              ))}
            </div>
          ) : null}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <a href={plans.pro.url} target="_blank" rel="noreferrer" className="rounded-lg bg-[#714b67] px-3 py-2 text-center text-white hover:bg-[#875a7b]">
              <div className="text-sm font-semibold">Pro · {plans.pro.price}</div>
              <div className="text-[10px] text-white/75">Unlimited demos &amp; shares, AI, perf</div>
            </a>
            <a href={plans.team.url} target="_blank" rel="noreferrer" className="rounded-lg border border-[#b07aa1]/50 px-3 py-2 text-center text-slate-100 hover:bg-white/5">
              <div className="text-sm font-semibold">Team · {plans.team.price}</div>
              <div className="text-[10px] text-slate-400">Pro for 5 people, shared library, dashboard</div>
            </a>
          </div>
          <a href={BILLING.enterpriseUrl} target="_blank" rel="noreferrer" className="mt-1 block text-center text-[11px] text-slate-500 hover:text-slate-300">
            Enterprise (SSO, SLA, custom integrations): contact us
          </a>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (key.trim()) void apply(key.trim());
            }}
          >
            <input
              value={key}
              onChange={(event) => setKey(event.target.value)}
              placeholder="Paste your Whop license key"
              aria-label="License key"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500"
            />
            <button type="submit" disabled={busy || !key.trim()} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-200 disabled:opacity-50">
              {busy ? 'Checking…' : 'Activate'}
            </button>
          </form>
        </>
      )}
      {status ? <p className={`mt-2 text-xs ${status.tone === 'ok' ? 'text-emerald-300' : 'text-red-300'}`}>{status.text}</p> : null}
    </section>
  );
}
