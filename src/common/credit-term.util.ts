import {
  CreditTerm,
  CREDIT_TERM_REQUIRED_PERCENT,
} from '../enums/credit-term.enum';

export const normalizeCreditTerm = (
  value?: string | CreditTerm | null,
  fallback: CreditTerm = CreditTerm.FULL_PAYMENT,
): CreditTerm => {
  if (!value) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (
    Object.values(CreditTerm).includes(normalized as CreditTerm)
  ) {
    return normalized as CreditTerm;
  }
  return fallback;
};

/** Required % of grand total that must be received before design starts. */
export const requiredPercentForCreditTerm = (
  creditTerm?: string | CreditTerm | null,
): number => {
  const term = normalizeCreditTerm(creditTerm);
  return CREDIT_TERM_REQUIRED_PERCENT[term];
};

export const paidPercentOfGrandTotal = (
  paidAmount: number,
  grandTotal: number,
): number => {
  const paid = Number(paidAmount) || 0;
  const total = Number(grandTotal) || 0;
  if (total <= 0) return 100;
  return Math.min(100, Math.max(0, (paid / total) * 100));
};

/** Design / workflow start gate. */
export const canStartDesign = (
  paidAmount: number,
  grandTotal: number,
  creditTerm?: string | CreditTerm | null,
): boolean => {
  const required = requiredPercentForCreditTerm(creditTerm);
  const paidPercent = paidPercentOfGrandTotal(paidAmount, grandTotal);
  return paidPercent + 1e-9 >= required;
};

/**
 * Delivery gate:
 * - full_payment: remaining must be ~0
 * - credit terms: outstanding balance allowed
 */
export const canDeliver = (
  remainingAmount: number,
  creditTerm?: string | CreditTerm | null,
): boolean => {
  const term = normalizeCreditTerm(creditTerm);
  if (term === CreditTerm.FULL_PAYMENT) {
    return (Number(remainingAmount) || 0) <= 1e-9;
  }
  return true;
};

/**
 * Legacy mapping: only forcePayment=true means full_payment.
 * forcePayment=false must NOT silently unlock full_credit (0%) —
 * callers should fall through to an explicit creditTerm or customer default.
 */
export const creditTermFromLegacyForcePayment = (
  forcePayment?: boolean | null,
): CreditTerm | null => {
  if (forcePayment === true) return CreditTerm.FULL_PAYMENT;
  return null;
};

export const defaultCreditTermForCustomerType = (
  customerType?: string | null,
): CreditTerm =>
  String(customerType || '').toLowerCase() === 'company'
    ? CreditTerm.ADVANCE_50
    : CreditTerm.FULL_PAYMENT;
