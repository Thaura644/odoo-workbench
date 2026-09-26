import { useEffect, useState } from 'react';
import type { TabId } from './HomeTab';

const TOUR_KEY = 'owb.tourDone';

type Step = { tab: TabId; icon: string; title: string; body: string };

const STEPS: Step[] = [
  {
    tab: 'home',
    icon: '👋',
    title: 'Welcome to Workbench',
    body: 'Your toolbox for the Odoo web client. This quick tour takes 30 seconds. You can replay it anytime with the ? button.'
  },
  {
    tab: 'home',
    icon: '🔍',
    title: 'Know what you are looking at',
    body: 'Home shows the model, record ID and XML ID of the page you are on. Click any value to copy it. "Inspect fields" reveals technical field names right on the page, with no developer mode needed.'
  },
  {
    tab: 'home',
    icon: '🛠',
    title: 'Developer mode in one click',
    body: 'Switch Odoo developer mode Off / On / With assets without editing the URL.'
  },
  {
    tab: 'debug',
    icon: '🐞',
    title: 'Find what makes Odoo slow',
    body: 'Start a performance check, use the page normally, then stop it. Workbench lists slow server calls, errors and heavy screens, ranked by severity.'
  },
  {
    tab: 'demo',
    icon: '🎬',
    title: 'Demos that never break',
    body: 'Press Record and do your demo once. Workbench writes it up as plain-English steps (“Set Customer to …”, “Click Confirm”). Press Present and a coach card on the page tells you what to do and what to say, and spotlights where to click.'
  },
  {
    tab: 'time',
    icon: '⏱',
    title: 'Time tracking that follows you',
    body: 'Start the timer and Workbench notices which task or record you are on. Team plan users push the day straight into Odoo timesheets.'
  },
  {
    tab: 'home',
    icon: '⚙',
    title: 'The floating button',
    body: 'On every Odoo page, the ⚙ button in the corner gives you the same tools: 🐞 Debug switches developer mode (?debug=1 or assets) in one click, ● Rec records a demo, 🔍 shows field names. Drag it anywhere. Alt+Shift+O opens this panel.'
  }
];

export function useTour(): { open: boolean; start: () => void; finish: () => void } {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void chrome.storage.local
      .get(TOUR_KEY)
      .then((result) => setOpen(!result[TOUR_KEY]))
      .catch(() => undefined);
  }, []);
  return {
    open,
    start: () => setOpen(true),
    finish: () => {
      setOpen(false);
      void chrome.storage.local.set({ [TOUR_KEY]: true }).catch(() => undefined);
    }
  };
}

export function Tour({ onTab, onClose }: { onTab: (tab: TabId) => void; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;

  useEffect(() => {
    onTab(step.tab);
  }, [step.tab, onTab]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowRight' && !last) setIndex((value) => value + 1);
      if (event.key === 'ArrowLeft' && index > 0) setIndex((value) => value - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, last, onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-slate-950/60 p-3 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      <div className="w-full rounded-2xl border border-brand-300/30 bg-slate-900 p-5 shadow-soft">
        <div className="text-3xl" aria-hidden>{step.icon}</div>
        <h2 id="tour-title" className="mt-2 text-lg font-semibold text-white">{step.title}</h2>
        <p className="mt-1 text-sm leading-relaxed text-slate-300">{step.body}</p>

        <div className="mt-4 flex items-center justify-between">
          <div className="flex gap-1.5" aria-label={`Step ${index + 1} of ${STEPS.length}`}>
            {STEPS.map((_, dot) => (
              <span key={dot} className={`h-1.5 rounded-full transition-all ${dot === index ? 'w-5 bg-brand-300' : 'w-1.5 bg-slate-600'}`} />
            ))}
          </div>
          <div className="flex gap-2 text-sm">
            {index === 0 ? (
              <button onClick={onClose} className="rounded-lg px-3 py-1.5 text-slate-400 hover:text-slate-200">Skip</button>
            ) : (
              <button onClick={() => setIndex(index - 1)} className="rounded-lg px-3 py-1.5 text-slate-300 hover:bg-white/5">Back</button>
            )}
            <button
              autoFocus
              onClick={() => (last ? onClose() : setIndex(index + 1))}
              className="rounded-lg bg-brand-500 px-4 py-1.5 font-semibold text-white hover:bg-brand-700"
            >
              {last ? 'Start using Workbench' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
