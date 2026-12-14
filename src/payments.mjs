import { nonnegativeInteger, positiveInteger } from './shared.mjs';

export function canRefund(capturedCents, refundedCents, requestedCents) {
  nonnegativeInteger(capturedCents, 'capturedCents');
  nonnegativeInteger(refundedCents, 'refundedCents');
  positiveInteger(requestedCents, 'requestedCents');
  if (refundedCents > capturedCents) throw new RangeError('Invalid refund history');
  return requestedCents <= capturedCents - refundedCents;
}

export function applyPayment(events, payment) {
  if (!Array.isArray(events) || typeof payment?.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(payment.id)) throw new TypeError('Invalid payment');
  positiveInteger(payment.amountCents, 'amountCents');
  const existing = events.find(e => e.id === payment.id);
  if (existing) {
    if (existing.amountCents !== payment.amountCents) throw new Error('PAYMENT_ID_CONFLICT');
    return events.map(e => ({ ...e }));
  }
  return [...events.map(e => ({ ...e })), { id: payment.id, amountCents: payment.amountCents }];
}

export function paymentState(totalCents, paidCents) {
  nonnegativeInteger(totalCents, 'totalCents');
  nonnegativeInteger(paidCents, 'paidCents');
  if (paidCents >= totalCents) return 'paid';
  return paidCents === 0 ? 'unpaid' : 'partial';
}
