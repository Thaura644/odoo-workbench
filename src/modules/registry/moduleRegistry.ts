export type ModuleId = 'demoFlow' | 'dataGuard' | 'fastApprove' | 'contextSync' | 'microLog';

export type ModuleTier = 'starter' | 'pro' | 'business';

export type ModuleDefinition = {
  id: ModuleId;
  name: string;
  tagline: string;
  /** Minimum commercial tier that unlocks the whole module. */
  tier: ModuleTier;
  /** Feature flags inside the module: free features are always on when enabled. */
  freeFeatures: string[];
  proFeatures: string[];
  /** Per-module storage namespace, prepended to every module key. */
  namespace: string;
};

/**
 * The five independent modules of Odoo Workbench. One install, one context
 * engine, one billing surface — each module activates separately and owns its
 * own storage namespace so modules never interfere with each other.
 */
export const MODULE_REGISTRY: Record<ModuleId, ModuleDefinition> = {
  demoFlow: {
    id: 'demoFlow',
    name: 'Demo Flow & Presentation Dock',
    tagline: 'Flawless live client demos without broken state.',
    tier: 'starter',
    freeFeatures: ['floatingDock', 'quickNavigation', 'contextDisplay', 'tabDuplication', 'scenarioRecorder', 'guidedReplay', 'safetyRail'],
    proFeatures: ['workspaces', 'synchronizedTabs', 'scenarioVersioning', 'fixtures', 'anonymizer', 'callouts', 'aiNarration', 'healthCheck', 'recoveryMode'],
    namespace: 'owb.demo.'
  },
  dataGuard: {
    id: 'dataGuard',
    name: 'DataGuard & Developer Inspector',
    tagline: 'Inspect Odoo technical info without developer mode.',
    tier: 'starter',
    freeFeatures: ['fieldInspector', 'contextIdentification', 'validationWarnings', 'copyTechnicalInfo'],
    proFeatures: ['modelExplorer', 'accessRightsInspection', 'rpcTimeline', 'rpcReplay', 'pasteToGrid', 'bulkValidation', 'aiErrorExplainer'],
    namespace: 'owb.dataguard.'
  },
  fastApprove: {
    id: 'fastApprove',
    name: 'FastApprove & Executive Portal',
    tagline: 'Review and approve Odoo records without menu hunting.',
    tier: 'business',
    freeFeatures: ['approvalBadge', 'pendingPopup', 'approveRejectWithConfirmation', 'approvalFilters'],
    proFeatures: ['multiInstanceInbox', 'bulkApproval', 'delegation', 'aiSummary', 'anomalyFlags', 'auditHistory', 'policies'],
    namespace: 'owb.approve.'
  },
  contextSync: {
    id: 'contextSync',
    name: 'ContextSync & Lead Collector',
    tagline: 'Capture web leads into Odoo CRM without retyping.',
    tier: 'business',
    freeFeatures: ['manualCapture', 'previewBeforeSend', 'duplicateDetection', 'basicFieldMapping'],
    proFeatures: ['aiExtraction', 'enrichment', 'linkedInCapture', 'studioFieldMapping', 'aiLeadSummary'],
    namespace: 'owb.sync.'
  },
  microLog: {
    id: 'microLog',
    name: 'MicroLog & Task Companion',
    tagline: 'Track time in Odoo and describe it automatically.',
    // Timer, local log and summaries are free; pushing timesheets to Odoo is Team.
    tier: 'starter',
    freeFeatures: ['startStopTimer', 'taskDetection', 'localSessions', 'manualTimesheet', 'dailySummary', 'idleWarning'],
    proFeatures: ['crossTabTracking', 'autoTaskSwitch', 'aiDescriptions', 'weeklySummary', 'profitabilityView'],
    namespace: 'owb.microlog.'
  }
};

export const MODULE_IDS: ModuleId[] = Object.keys(MODULE_REGISTRY) as ModuleId[];

/** Commercial tier ladder: each tier unlocks everything below it. */
export const TIER_ORDER: Record<ModuleTier, number> = { starter: 1, pro: 2, business: 3 };

export type ModuleSettings = {
  version: 1;
  modules: Record<ModuleId, { enabled: boolean }>;
};

export const DEFAULT_MODULE_SETTINGS: ModuleSettings = {
  version: 1,
  modules: {
    demoFlow: { enabled: true },
    dataGuard: { enabled: true },
    fastApprove: { enabled: false },
    contextSync: { enabled: false },
    microLog: { enabled: true }
  }
};

export const MODULE_SETTINGS_KEY = 'owb.moduleSettings';

/** Resolve whether a module may be used, given the license tier and stored settings. */
export function isModuleUsable(
  moduleId: ModuleId,
  settings: ModuleSettings,
  licenseTier: ModuleTier
): boolean {
  if (!settings.modules[moduleId]?.enabled) return false;
  return TIER_ORDER[licenseTier] >= TIER_ORDER[MODULE_REGISTRY[moduleId].tier];
}

export function isModuleId(value: unknown): value is ModuleId {
  return typeof value === 'string' && value in MODULE_REGISTRY;
}

/** Validate and normalize untrusted settings from storage. */
export function normalizeModuleSettings(value: unknown): ModuleSettings {
  const source = value as Partial<ModuleSettings> | undefined;
  const modules = {} as ModuleSettings['modules'];
  for (const id of MODULE_IDS) {
    const entry = source?.modules?.[id];
    modules[id] = { enabled: typeof entry?.enabled === 'boolean' ? entry.enabled : DEFAULT_MODULE_SETTINGS.modules[id].enabled };
  }
  return { version: 1, modules };
}
