/**
 * Shareable demo links. The whole demo is compressed into the URL fragment
 * (`https://odoo-workbench.vercel.app/s#d=…`), so it never reaches any server:
 * no database, no storage, nothing to leak. Imports are treated as untrusted.
 */
import type { DemoStep, DemoStepKind, StepTarget } from './demoEngine';

export const SHARE_BASE = 'https://odoo-workbench.vercel.app/s';
export const SHARE_VERSION = 1;

export type SharedDemo = {
  title: string;
  startUrl?: string;
  createdAt: number;
  steps: Array<Omit<DemoStep, 'id' | 'at'>>;
};

const KINDS: DemoStepKind[] = ['click', 'input', 'route', 'filter', 'view', 'menu', 'button', 'fill', 'open', 'search', 'navigate'];
const AREAS: NonNullable<StepTarget['area']>[] = ['menu', 'apps', 'control', 'form', 'list', 'kanban', 'statusbar', 'tabs', 'dialog', 'search', 'breadcrumb', 'page'];
const MAX_STEPS = 200;

// Compact wire format: short keys keep links small.
type WireStep = { k: string; t?: string; h?: string; s?: string; v?: string; u?: string; b?: string; m?: string; g?: Record<string, string> };
type Wire = { v: number; t: string; u?: string; c: number; s: WireStep[] };

const str = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim() ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : undefined;

/** Only plain http(s) URLs; anything else (javascript:, data:, …) is dropped. */
export function safeUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const output = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(output).arrayBuffer());
}

/** First screen of the demo: the "Start on …" step, else the first step URL. */
export function startUrlOf(steps: Array<Pick<DemoStep, 'url'>>, fallback?: string): string | undefined {
  return safeUrl(steps.find((step) => step.url)?.url) ?? safeUrl(fallback);
}

export async function encodeShare(demo: SharedDemo): Promise<string> {
  const wire: Wire = {
    v: SHARE_VERSION,
    t: demo.title,
    u: demo.startUrl,
    c: demo.createdAt,
    s: demo.steps.slice(0, MAX_STEPS).map((step) => {
      const target = Object.fromEntries(Object.entries(step.target ?? {}).filter(([, value]) => typeof value === 'string' && value)) as Record<string, string>;
      return {
        k: step.kind,
        t: step.title,
        h: step.hint,
        s: step.say,
        v: step.value,
        u: step.url,
        b: step.breadcrumb,
        m: step.model,
        g: Object.keys(target).length ? target : undefined
      };
    })
  };
  const compressed = await pipe(new TextEncoder().encode(JSON.stringify(wire)), new CompressionStream('deflate-raw'));
  return `${SHARE_BASE}#d=${toBase64Url(compressed)}`;
}

/** Decode and sanitize a shared payload (the part after `#d=`). Throws on garbage. */
export async function decodeShare(payload: string): Promise<SharedDemo> {
  const clean = payload.replace(/^.*#d=/, '').trim();
  if (!/^[A-Za-z0-9_-]{8,}$/.test(clean) || clean.length > 400_000) throw new Error('This is not a Workbench demo link');
  const json = new TextDecoder().decode(await pipe(fromBase64Url(clean), new DecompressionStream('deflate-raw')));
  const wire = JSON.parse(json) as Partial<Wire>;
  if (wire.v !== SHARE_VERSION || !Array.isArray(wire.s)) throw new Error('Unsupported demo link version');

  const startUrl = safeUrl(wire.u);
  const origin = startUrl ? new URL(startUrl).origin : undefined;

  const steps = wire.s.slice(0, MAX_STEPS).flatMap((raw): SharedDemo['steps'] => {
    if (!raw || typeof raw !== 'object' || !KINDS.includes(raw.k as DemoStepKind)) return [];
    // Steps may only navigate within the demo's own Odoo site.
    const url = safeUrl(raw.u);
    const sameSite = url && (!origin || new URL(url).origin === origin) ? url : undefined;
    const target: StepTarget = {};
    const g = raw.g && typeof raw.g === 'object' ? raw.g : {};
    for (const key of ['field', 'button', 'buttonType', 'menuXmlId', 'hook', 'text'] as const) {
      const value = str(g[key], 120);
      if (value) target[key] = value;
    }
    if (AREAS.includes(g.area as NonNullable<StepTarget['area']>)) target.area = g.area as StepTarget['area'];
    return [
      {
        kind: raw.k as DemoStepKind,
        title: str(raw.t, 160),
        hint: str(raw.h, 200),
        say: str(raw.s, 240),
        value: str(raw.v, 200),
        url: sameSite,
        breadcrumb: str(raw.b, 160),
        model: str(raw.m, 80),
        target
      }
    ];
  });
  if (steps.length === 0) throw new Error('This demo link has no steps');
  return {
    title: str(wire.t, 120) ?? 'Shared demo',
    startUrl,
    createdAt: typeof wire.c === 'number' ? wire.c : Date.now(),
    steps
  };
}

/** Re-point a demo at another Odoo site (same paths, different host). */
export function rebaseDemo(demo: SharedDemo, origin: string): SharedDemo {
  const target = safeUrl(origin);
  if (!target) return demo;
  const base = new URL(target).origin;
  const move = (value?: string) => {
    const url = safeUrl(value);
    if (!url) return undefined;
    const parsed = new URL(url);
    return `${base}${parsed.pathname}${parsed.search}${parsed.hash}`;
  };
  return { ...demo, startUrl: move(demo.startUrl), steps: demo.steps.map((step) => ({ ...step, url: move(step.url) })) };
}
