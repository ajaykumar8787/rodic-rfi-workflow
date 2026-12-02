export type UserRole = 'Contractor' | 'Engineer' | 'PM' | 'Admin';

export type RfiStatus =
  | 'Draft'
  | 'Submitted'
  | 'Scheduled'
  | 'Inspected'
  | 'Approved'
  | 'Rejected'
  | 'Partly approved'
  | 'Revoked';

export const OPEN_STATUSES: RfiStatus[] = ['Draft', 'Submitted', 'Scheduled', 'Inspected'];
export const UNDER_INSPECTION_STATUSES: RfiStatus[] = ['Submitted', 'Scheduled', 'Inspected'];

export interface TransitionRule {
  from: RfiStatus;
  to: RfiStatus;
  allowedRoles: UserRole[];
  description: string;
}

export const TRANSITION_RULES: TransitionRule[] = [
  {
    from: 'Draft',
    to: 'Submitted',
    allowedRoles: ['Contractor'],
    description: 'Contractor submits Draft RFI for inspection',
  },
  {
    from: 'Submitted',
    to: 'Scheduled',
    allowedRoles: ['Engineer'],
    description: 'Engineer schedules site inspection',
  },
  {
    from: 'Scheduled',
    to: 'Inspected',
    allowedRoles: ['Engineer'],
    description: 'Engineer completes site inspection',
  },
  {
    from: 'Inspected',
    to: 'Approved',
    allowedRoles: ['Engineer'],
    description: 'Engineer approves inspected stretch',
  },
  {
    from: 'Inspected',
    to: 'Rejected',
    allowedRoles: ['Engineer'],
    description: 'Engineer rejects inspected stretch with reason',
  },
  {
    from: 'Inspected',
    to: 'Partly approved',
    allowedRoles: ['Engineer'],
    description: 'Engineer approves part of range and splits rejected portion into revision',
  },
  {
    from: 'Rejected',
    to: 'Submitted',
    allowedRoles: ['Contractor'],
    description: 'Contractor corrects rejected work and resubmits as revision',
  },
  {
    from: 'Approved',
    to: 'Revoked',
    allowedRoles: ['Engineer'],
    description: 'Engineer revokes approval after failed lab test (Variant B)',
  },
  {
    from: 'Partly approved',
    to: 'Revoked',
    allowedRoles: ['Engineer'],
    description: 'Engineer revokes partial approval after failed lab test (Variant B)',
  },
];

export class StateTransitionError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'StateTransitionError';
    this.statusCode = statusCode;
  }
}

export function validateTransition(
  fromStatus: RfiStatus,
  toStatus: RfiStatus,
  userRole: UserRole
): TransitionRule {
  const validTargets = TRANSITION_RULES.filter((r) => r.from === fromStatus);
  const matchingRule = validTargets.find((r) => r.to === toStatus);

  if (!matchingRule) {
    const allowedList =
      validTargets.length > 0 ? validTargets.map((r) => r.to).join(', ') : 'none (terminal state)';
    throw new StateTransitionError(
      `Invalid state transition from '${fromStatus}' to '${toStatus}'. Allowed next states from '${fromStatus}': ${allowedList}.`,
      400
    );
  }

  if (!matchingRule.allowedRoles.includes(userRole)) {
    throw new StateTransitionError(
      `Role '${userRole}' is not permitted to transition an RFI from '${fromStatus}' to '${toStatus}'. Required role: ${matchingRule.allowedRoles.join(', ')}.`,
      403
    );
  }

  return matchingRule;
}
