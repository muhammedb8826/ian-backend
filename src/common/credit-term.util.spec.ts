/// <reference types="jest" />

import { CreditTerm } from '../enums/credit-term.enum';
import {
  canDeliver,
  canStartDesign,
  paidPercentOfGrandTotal,
  requiredPercentForCreditTerm,
} from './credit-term.util';

describe('credit-term.util', () => {
  it('maps required percents', () => {
    expect(requiredPercentForCreditTerm(CreditTerm.FULL_CREDIT)).toBe(0);
    expect(requiredPercentForCreditTerm(CreditTerm.ADVANCE_30)).toBe(30);
    expect(requiredPercentForCreditTerm(CreditTerm.ADVANCE_50)).toBe(50);
    expect(requiredPercentForCreditTerm(CreditTerm.FULL_PAYMENT)).toBe(100);
  });

  it('computes paid percent safely', () => {
    expect(paidPercentOfGrandTotal(30, 100)).toBe(30);
    expect(paidPercentOfGrandTotal(0, 100)).toBe(0);
    expect(paidPercentOfGrandTotal(10, 0)).toBe(100);
  });

  it('gates design by threshold', () => {
    expect(canStartDesign(0, 100, CreditTerm.FULL_CREDIT)).toBe(true);
    expect(canStartDesign(0, 100, CreditTerm.FULL_PAYMENT)).toBe(false);
    expect(canStartDesign(29, 100, CreditTerm.ADVANCE_30)).toBe(false);
    expect(canStartDesign(30, 100, CreditTerm.ADVANCE_30)).toBe(true);
    expect(canStartDesign(50, 100, CreditTerm.ADVANCE_50)).toBe(true);
  });

  it('requires settlement except for full credit', () => {
    expect(canDeliver(10, CreditTerm.FULL_PAYMENT)).toBe(false);
    expect(canDeliver(0, CreditTerm.FULL_PAYMENT)).toBe(true);
    expect(canDeliver(40, CreditTerm.ADVANCE_30)).toBe(false);
    expect(canDeliver(1, CreditTerm.ADVANCE_50)).toBe(false);
    expect(canDeliver(100, CreditTerm.FULL_CREDIT)).toBe(true);
  });
});
