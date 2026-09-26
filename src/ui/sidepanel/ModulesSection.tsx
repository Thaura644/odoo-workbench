import { useCallback, useEffect, useState } from 'react';
import { MODULE_IDS, MODULE_REGISTRY, normalizeModuleSettings, type ModuleId, type ModuleSettings } from '@/modules/registry/moduleRegistry';

async function send<T = Record<string, unknown>>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

const TIER_BADGE: Record<string, string> = {
  starter: 'bg-emerald-500/15 text-emerald-300',
  pro: 'bg-brand-500/20 text-brand-100',
  business: 'bg-sky-500/15 text-sky-300'
};

const TIER_NAME: Record<string, string> = { starter: 'free', pro: 'pro', business: 'team' };

export function ModulesSection({ onSettings }: { onSettings?: (settings: ModuleSettings) => void } = {}) {
  const [settings, setSettings] = useState<ModuleSettings | undefined>();
  const [error, setError] = useState<string | undefined>();

  const refresh = useCallback(async () => {
    const response = await send<{ ok: boolean; settings?: unknown }>({ type: 'MODULE_GET_SETTINGS', timestamp: Date.now() });
    if (response.settings) setSettings(normalizeModuleSettings(response.settings));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (settings) onSettings?.(settings);
  }, [settings, onSettings]);

  const toggle = async (moduleId: ModuleId, enabled: boolean) => {
    setError(undefined);
    const response = await send<{ ok: boolean; error?: string; settings?: unknown }>({
      type: 'MODULE_TOGGLE', moduleId, enabled, timestamp: Date.now()
    });
    if (!response.ok) setError(response.error ?? 'Could not change the module');
    if (response.settings) setSettings(normalizeModuleSettings(response.settings));
  };

  return (
    <section className="rounded-xl border border-white/10 bg-slate-900 p-4 shadow-soft">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-slate-300">Modules</h2>
      {error ? <p className="mb-2 text-xs text-red-300">{error}</p> : null}
      <ul className="space-y-2">
        {MODULE_IDS.map((id) => {
          const definition = MODULE_REGISTRY[id];
          const enabled = settings?.modules[id]?.enabled ?? false;
          return (
            <li key={id} className="flex items-start justify-between gap-3 rounded-lg border border-white/10 bg-slate-900/60 px-3 py-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm text-slate-200">{definition.name}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] uppercase ${TIER_BADGE[definition.tier]}`}>{TIER_NAME[definition.tier]}</span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">{definition.tagline}</p>
              </div>
              <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-slate-400">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(event) => void toggle(id, event.target.checked)}
                  className="h-4 w-4 accent-[#714b67]"
                />
                {enabled ? 'On' : 'Off'}
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
