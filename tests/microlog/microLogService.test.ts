import { describe, expect, it } from 'vitest';
import { MicroLogService, localDate } from '@/modules/microlog/microLogService';

function buildService() {
  const store = new Map<string, unknown>();
  const service = new MicroLogService({
    read: async (key, fallback) => (store.get(key) as never) ?? fallback,
    write: async (key, value) => {
      store.set(key, value);
    }
  });
  return { service, store };
}

describe('MicroLogService drafts', () => {
  it('groups entries per record, rounds to 15 min and tracks billable', async () => {
    const { service } = buildService();
    await service.addManualEntry({ model: 'project.task', recordId: 7, name: 'Task A', minutes: 20, billable: true, description: 'Fixed report' });
    await service.addManualEntry({ model: 'project.task', recordId: 7, name: 'Task A', minutes: 20, billable: false });
    await service.addManualEntry({ model: 'project.task', recordId: 9, name: 'Task B', minutes: 5, billable: false });

    const draft = await service.buildDraft(localDate(Date.now()));
    expect(draft).toBeDefined();
    expect(draft!.lines).toHaveLength(2);

    const a = draft!.lines.find((line) => line.recordId === 7)!;
    expect(a.hours).toBe(0.75); // 40 min -> 45 min
    expect(a.billable).toBe(true);
    expect(a.entryIds).toHaveLength(2);
    expect('group' in a).toBe(false);

    const b = draft!.lines.find((line) => line.recordId === 9)!;
    expect(b.hours).toBe(0.25); // minimum rounding unit
    expect(b.billable).toBe(false);

    expect(draft!.billable).toBe(true);
    expect(draft!.hours).toBe(1);
  });

  it('excludes pushed entries from later drafts', async () => {
    const { service } = buildService();
    await service.addManualEntry({ model: 'project.task', recordId: 1, minutes: 30 });
    const today = localDate(Date.now());
    const draft = await service.buildDraft(today);
    await service.markPushed(draft!.entryIds);
    expect(await service.buildDraft(today)).toBeUndefined();
  });
});
