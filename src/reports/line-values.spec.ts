import { describe, it, expect } from '@jest/globals';
import type { OrderItems } from '../entities/order-item.entity';
import { allocatedSale, lineCost, lineSales } from './line-values';

describe('Order cost snapshots', () => {
  it('includes production beyond BOM and preserves a sale below cost', () => {
    const line = {
      costCaptured: true,
      totalCost: 1320,
      components: [{ totalCost: 954 }],
      totalAmount: 1200,
      quantity: 2,
      unitPrice: 1200,
      pricing: { sellingPrice: 999 },
    } as OrderItems;
    expect(lineCost(line)).toBe(1320);
    expect(lineSales(line) - lineCost(line)).toBe(-120);
  });
  it('keeps captured zero costs separate from later catalog changes', () => {
    expect(
      lineCost({
        costCaptured: true,
        totalCost: 0,
        unit: 6,
        pricing: { costPrice: 300 },
      } as OrderItems),
    ).toBe(0);
  });
  it('keeps sales for a piece without dimensions or a current price', () => {
    expect(lineSales({ totalAmount: 210, quantity: 3 } as OrderItems)).toBe(
      210,
    );
  });
});

it('allocates an order discount once and keeps VAT out of sales', () => {
  const order = {
    totalAmount: 900,
    grandTotal: 1035,
    tax: 135,
    orderItems: [{ totalAmount: 600 }, { totalAmount: 400 }],
  } as import('../entities/order.entity').Order;
  expect(
    order.orderItems.map((line) => allocatedSale(order, line).sales),
  ).toEqual([540, 360]);
});
