export enum CreditTerm {
  FULL_CREDIT = 'full_credit',
  ADVANCE_30 = 'advance_30',
  ADVANCE_50 = 'advance_50',
  FULL_PAYMENT = 'full_payment',
}

export const CREDIT_TERM_REQUIRED_PERCENT: Record<CreditTerm, number> = {
  [CreditTerm.FULL_CREDIT]: 0,
  [CreditTerm.ADVANCE_30]: 30,
  [CreditTerm.ADVANCE_50]: 50,
  [CreditTerm.FULL_PAYMENT]: 100,
};

export const CREDIT_TERM_LABELS: Record<CreditTerm, string> = {
  [CreditTerm.FULL_CREDIT]: 'Full credit (0% upfront)',
  [CreditTerm.ADVANCE_30]: '30% advance',
  [CreditTerm.ADVANCE_50]: '50% advance',
  [CreditTerm.FULL_PAYMENT]: 'Full payment (100%)',
};
