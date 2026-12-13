import { describe, expect, it } from '@jest/globals';
import { proformaPeriod } from './proforma-period';

describe('proforma dates', () => {
  const midnight = new Date('2026-12-13T21:00:00Z');
  it('switches business days at Nairobi midnight', () => {
    expect(() =>
      proformaPeriod('2026-12-13', '2026-12-15', undefined, midnight),
    ).toThrow('past');
    expect(
      proformaPeriod('2026-12-14', '2026-12-14', undefined, midnight).issueDate,
    ).toEqual(new Date('2026-12-14T00:00:00Z'));
  });
  it('allows an unchanged historical date but blocks backdating on edit', () => {
    const old = new Date('2026-12-10T00:00:00Z');
    expect(proformaPeriod(old, '2026-12-18', old, midnight).issueDate).toEqual(
      old,
    );
    expect(() =>
      proformaPeriod('2026-12-11', '2026-12-18', old, midnight),
    ).toThrow('past');
  });
  it('rejects reversed and invalid dates', () => {
    expect(() =>
      proformaPeriod('2026-12-20', '2026-12-19', undefined, midnight),
    ).toThrow('before');
    expect(() =>
      proformaPeriod('2027-02-29', '2027-03-01', undefined, midnight),
    ).toThrow('Valid');
  });
});
