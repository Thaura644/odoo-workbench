export type PolicyResult = {
  allowed: boolean;
  reason?: string;
};

export type PolicyContext = {
  database?: string;
  user?: string;
  route?: string;
  model?: string;
  recordId?: number;
};

export class PolicyChecks {
  static validateWrite(context: PolicyContext): PolicyResult {
    if (!context.database || !context.user) {
      return { allowed: false, reason: 'Missing database or user context' };
    }

    if (!context.route || !context.route.startsWith('/web')) {
      return { allowed: false, reason: 'Write requires an Odoo page context' };
    }

    if (context.model && !context.model.includes('.')) {
      return { allowed: false, reason: 'Model name is not an Odoo model identifier' };
    }

    return { allowed: true };
  }

  static validateScenario(context: PolicyContext): PolicyResult {
    if (!context.database) {
      return { allowed: false, reason: 'Scenario requires a database baseline' };
    }

    if (!context.route) {
      return { allowed: false, reason: 'Scenario requires a route baseline' };
    }

    return { allowed: true };
  }
}
