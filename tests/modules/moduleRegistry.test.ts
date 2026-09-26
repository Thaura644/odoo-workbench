import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODULE_SETTINGS,
  MODULE_IDS,
  MODULE_REGISTRY,
  isModuleUsable,
  normalizeModuleSettings
} from '@/modules/registry/moduleRegistry';

describe('moduleRegistry', () => {
  it('defines exactly the five independent modules', () => {
    expect(MODULE_IDS).toEqual(['demoFlow', 'dataGuard', 'fastApprove', 'contextSync', 'microLog']);
    for (const id of MODULE_IDS) {
      expect(MODULE_REGISTRY[id].namespace).toMatch(/^owb\./);
      expect(MODULE_REGISTRY[id].freeFeatures.length).toBeGreaterThan(0);
    }
  });

  it('enables starter modules on the starter tier and gates business modules', () => {
    expect(isModuleUsable('demoFlow', DEFAULT_MODULE_SETTINGS, 'starter')).toBe(true);
    expect(isModuleUsable('dataGuard', DEFAULT_MODULE_SETTINGS, 'starter')).toBe(true);
    expect(isModuleUsable('fastApprove', { ...DEFAULT_MODULE_SETTINGS, modules: { ...DEFAULT_MODULE_SETTINGS.modules, fastApprove: { enabled: true } } }, 'starter')).toBe(false);
    expect(isModuleUsable('fastApprove', { ...DEFAULT_MODULE_SETTINGS, modules: { ...DEFAULT_MODULE_SETTINGS.modules, fastApprove: { enabled: true } } }, 'business')).toBe(true);
  });

  it('blocks disabled modules even with a high tier', () => {
    expect(isModuleUsable('demoFlow', DEFAULT_MODULE_SETTINGS, 'business')).toBe(true);
    const disabled = normalizeModuleSettings({ modules: { demoFlow: { enabled: false } } });
    expect(isModuleUsable('demoFlow', disabled, 'business')).toBe(false);
  });

  it('normalizes untrusted settings back to defaults', () => {
    expect(normalizeModuleSettings(undefined)).toEqual(DEFAULT_MODULE_SETTINGS);
    expect(normalizeModuleSettings({ modules: { demoFlow: { enabled: 'yes' }, microLog: { enabled: true } } })).toEqual({
      version: 1,
      modules: {
        ...DEFAULT_MODULE_SETTINGS.modules,
        microLog: { enabled: true }
      }
    });
  });
});
