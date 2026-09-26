export type WriteApprovalContext = {
  database?: string;
  user?: string;
  model?: string;
  route?: string;
  recordId?: number;
};

export type WriteApprovalDecision = {
  allowed: boolean;
  requiresConfirmation: boolean;
  reason?: string;
};

export class WriteGuard {
  static evaluate(context: WriteApprovalContext): WriteApprovalDecision {
    if (!context.database || !context.user) {
      return { allowed: false, requiresConfirmation: false, reason: 'Missing database or user context' };
    }

    if (!context.route || !context.route.startsWith('/web')) {
      return { allowed: false, requiresConfirmation: false, reason: 'Write requires an Odoo page context' };
    }

    if (!context.model || !context.model.includes('.')) {
      return { allowed: false, requiresConfirmation: false, reason: 'Invalid or missing model context' };
    }

    return {
      allowed: true,
      requiresConfirmation: true,
      reason: 'User confirmation required before Odoo writes are allowed'
    };
  }

  static finalise(context: WriteApprovalContext, confirmed: boolean): WriteApprovalDecision {
    if (!confirmed) {
      return { allowed: false, requiresConfirmation: false, reason: 'User cancelled the write action' };
    }

    const decision = this.evaluate(context);
    if (!decision.allowed) {
      return decision;
    }

    return {
      allowed: true,
      requiresConfirmation: false,
      reason: 'Write approved and queued for execution'
    };
  }
}
