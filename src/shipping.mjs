import { nonnegativeInteger, positiveInteger } from './shared.mjs';

export function retryAttempts(requested, options) {
  nonnegativeInteger(requested, 'requested');
  const maxAttempts = options?.maxAttempts;
  if (maxAttempts === undefined) return requested;
  nonnegativeInteger(maxAttempts, 'maxAttempts');
  return Math.min(requested, maxAttempts);
}

export function retryDelayMs(attempt, initialMs, capMs) {
  positiveInteger(attempt, 'attempt');
  nonnegativeInteger(initialMs, 'initialMs');
  nonnegativeInteger(capMs, 'capMs');
  if (attempt > 30) throw new RangeError('attempt exceeds trial limit');
  return Math.min(capMs, initialMs * 2 ** (attempt - 1));
}

export function deliveryDate(startDay, businessDays) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDay)) throw new RangeError('ISO date required');
  const date = new Date(startDay + 'T12:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== startDay) throw new RangeError('Invalid date');
  nonnegativeInteger(businessDays, 'businessDays');
  if (businessDays > 366) throw new RangeError('businessDays exceeds trial limit');
  while (businessDays > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (![0, 6].includes(date.getUTCDay())) businessDays--;
  }
  return date.toISOString().slice(0, 10);
}
