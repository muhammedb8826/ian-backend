import { describe, it, expect } from '@jest/globals';
import { financeAction, nextDepartment } from './handoff';
import type { Order } from '../entities/order.entity';
import type { OrderItems } from '../entities/order-item.entity';

const order = { adminApproval: true, handoff: { released: true } } as Order;
const finance = { id: 'f', roles: 'FINANCE', permissions: ['jobs.confirm'] };
const done = {
  quantity: 10,
  quantityProduced: 10,
  quantityQualityControlled: 10,
  status: 'Completed',
} as OrderItems;
const partial = {
  ...done,
  quantityProduced: 5,
  quantityQualityControlled: 5,
  status: 'Production',
};
const awaitingQc = { ...done, quantityQualityControlled: 9, status: 'Printed' };

describe('Finance confirmation', () => {
  it('blocks release until some production passes QC', () => {
    for (const lines of [[], [{ ...partial, quantityQualityControlled: 0 }]]) {
      expect(() => financeAction(order, lines, true, finance)).toThrow(
        /Finish production/,
      );
    }
  });
  it('permits partial production and mixed lines', () => {
    for (const lines of [[partial], [done, partial], [done, awaitingQc]]) {
      expect(nextDepartment(order, lines)).toBe('Finance (Gate 2)');
      expect(financeAction(order, lines, true, finance)).toBe('confirm');
    }
  });
  it('separates payment recording from signing', () => {
    const clerk = { ...finance, permissions: ['jobs.payment'] };
    expect(financeAction(order, [partial], false, clerk)).toBe('payment');
    expect(() => financeAction(order, [done], true, clerk)).toThrow(
      /permission/,
    );
  });
  it('rejects duplicate confirmations', () => {
    const confirmed = {
      ...order,
      handoff: { ...order.handoff, confirmed: true },
    } as Order;
    expect(() => financeAction(confirmed, [done], true, finance)).toThrow(
      /already confirmed/,
    );
  });
});
