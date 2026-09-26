/** How a guided-replay step finds its element again on a live page. */
export type StepTarget = {
  /** Odoo field technical name (form field or list column). */
  field?: string;
  /** Odoo button `name` (Python method or action id) and its type. */
  button?: string;
  buttonType?: string;
  /** Main menu xmlid, e.g. "sale.menu_sale_quotations". */
  menuXmlId?: string;
  /** Stable Odoo CSS hook, e.g. "o_list_button_add". */
  hook?: string;
  /** Visible text to match when nothing more specific exists. */
  text?: string;
  /** Where on the screen the element lives, used in hints. */
  area?: 'menu' | 'apps' | 'control' | 'form' | 'list' | 'kanban' | 'statusbar' | 'tabs' | 'dialog' | 'search' | 'breadcrumb' | 'page';
};

export type DemoStepKind =
  | 'click'
  | 'input'
  | 'route'
  | 'filter'
  | 'view'
  // Semantic kinds (guided replay v2)
  | 'menu'
  | 'button'
  | 'fill'
  | 'open'
  | 'search'
  | 'navigate';

export type DemoStep = {
  id: string;
  kind: DemoStepKind;
  selector?: string;
  value?: string;
  route?: string;
  label?: string;
  at: number;
  /** Plain-language instruction shown to the presenter ("Set Customer to …"). */
  title?: string;
  /** Where to find it / what happens ("Top-left, next to the search bar"). */
  hint?: string;
  /** Talk-track line for the audience. */
  say?: string;
  target?: StepTarget;
  /** Screen context when the step was recorded. */
  model?: string;
  viewType?: string;
  breadcrumb?: string;
  /** URL the step leads to (navigation that followed the action). */
  url?: string;
};

export type DemoScenario = {
  id: string;
  title: string;
  version: 1;
  createdAt: number;
  steps: DemoStep[];
};

const STORAGE_KEY = 'demo.scenarios';
const MAX_SCENARIOS = 50;

const safeValue = (value: string) => (value.length > 200 ? value.slice(0, 200) : value);

export class DemoEngine {
  private recording?: DemoScenario;

  async start(title: string): Promise<DemoScenario> {
    this.recording = {
      id: crypto.randomUUID(),
      title: safeValue(title),
      version: 1,
      createdAt: Date.now(),
      steps: []
    };
    await chrome.storage.session.set({ recording: this.recording });
    return this.recording;
  }

  async capture(step: Omit<DemoStep, 'id' | 'at'>): Promise<DemoScenario | undefined> {
    if (!this.recording) return undefined;
    this.recording.steps.push({
      ...step,
      id: crypto.randomUUID(),
      at: Date.now(),
      value: step.value ? safeValue(step.value) : undefined
    });
    await chrome.storage.session.set({ recording: this.recording });
    return this.recording;
  }

  async stop(): Promise<DemoScenario | undefined> {
    const result = this.recording;
    this.recording = undefined;
    await chrome.storage.session.remove('recording');

    if (!result) return undefined;
    const existing = ((await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] as DemoScenario[] | undefined) ?? [];
    const next = [...existing.slice(-(MAX_SCENARIOS - 1)), result];
    await chrome.storage.local.set({ [STORAGE_KEY]: next });
    return result;
  }

  async list(): Promise<DemoScenario[]> {
    const existing = ((await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] as DemoScenario[] | undefined) ?? [];
    return existing;
  }
}
