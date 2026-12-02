import { describe, expect, it } from 'vitest';
import { StateTransitionError, validateTransition } from '../src/domain/stateMachine';

describe('RFI Server State Machine', () => {
  it('allows valid workflow transitions for the authorized role', () => {
    expect(() => validateTransition('Draft', 'Submitted', 'Contractor')).not.toThrow();
    expect(() => validateTransition('Submitted', 'Scheduled', 'Engineer')).not.toThrow();
    expect(() => validateTransition('Scheduled', 'Inspected', 'Engineer')).not.toThrow();
    expect(() => validateTransition('Inspected', 'Approved', 'Engineer')).not.toThrow();
    expect(() => validateTransition('Inspected', 'Rejected', 'Engineer')).not.toThrow();
    expect(() => validateTransition('Inspected', 'Partly approved', 'Engineer')).not.toThrow();
    expect(() => validateTransition('Rejected', 'Submitted', 'Contractor')).not.toThrow();
  });

  it('rejects skipping states with 400 error', () => {
    expect(() => validateTransition('Draft', 'Approved', 'Engineer')).toThrowError(
      StateTransitionError
    );
    try {
      validateTransition('Submitted', 'Approved', 'Engineer');
    } catch (e) {
      const err = e as StateTransitionError;
      expect(err.statusCode).toBe(400);
      expect(err.message).toContain("Invalid state transition from 'Submitted' to 'Approved'");
    }
  });

  it('rejects wrong roles with 403 error', () => {
    try {
      validateTransition('Inspected', 'Approved', 'Contractor');
      expect.unreachable('Should have thrown 403');
    } catch (e) {
      const err = e as StateTransitionError;
      expect(err.statusCode).toBe(403);
      expect(err.message).toContain("Role 'Contractor' is not permitted");
    }

    try {
      validateTransition('Draft', 'Submitted', 'Engineer');
      expect.unreachable('Should have thrown 403');
    } catch (e) {
      const err = e as StateTransitionError;
      expect(err.statusCode).toBe(403);
    }
  });
});
