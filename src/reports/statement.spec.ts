/// <reference types="jest" />
import { Order } from '../entities/order.entity';
import { aging, statements, businessDay } from './statement';

const tx = (day: string, amount: number, status = 'Paid') => ({
  id: day,
  date: new Date(day),
  status,
  amount,
  paymentMethod: 'cash',
  reference: day,
});
const order = {
  id: 'job',
  series: 'J1',
  customerId: 'a',
  customer: { fullName: 'Example' },
  orderDate: new Date('2026-01-01'),
  grandTotal: 125.65,
  paymentTerm: [
    {
      creditTerm: 'full_credit',
      totalAmount: 125.65,
      transactions: [
        tx('2026-01-20', 25.55),
        tx('2026-02-05', 10.1),
        tx('2026-02-06', 40, 'Pending'),
        tx('2026-03-01', 90),
      ],
    },
  ],
  handoff: {
    dueDates: [
      { date: '2026-01-31', at: '2026-01-01' },
      { date: '2026-03-10', at: '2026-03-02' },
    ],
  },
} as unknown as Order;
const calculate = (source: Order[]) =>
  statements(source, '2026-02-01', '2026-02-28', new Map(), () => ({
    revenue: 100,
    cost: 60,
    commission: 5,
  }));

it('carries opening debt, excludes pending and subsequent payments and respects historical due dates', () => {
  const [row] = calculate([order]);
  expect(row).toMatchObject({
    opening: 100.1,
    billed: 0,
    collected: 10.1,
    closing: 90,
    credit: 90,
    profit: 0,
  });
  expect(row.ledger).toHaveLength(1);
  expect(row.ledger[0]).toMatchObject({ officer: 'Unrecorded', balance: 90 });
  expect(row.invoices[0]).toMatchObject({
    due: '2026-01-31',
    bucket: '1-30',
    difference: 0,
  });
});

it('keeps customers separate and flags unmatched receipts without manufacturing payments', () => {
  const extra = {
    ...order,
    id: 'other',
    customerId: 'b',
    orderDate: new Date('2026-01-31T21:00:00Z'),
    paymentTerm: [{ totalAmount: 25, transactions: [] }],
  } as Order;
  const rows = calculate([order, extra]);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ opening: 0, closing: 125.65, profit: 35 });
  expect(rows[0].invoices[0].difference).toBe(25);
  expect(businessDay(new Date('2026-02-28T21:00:00Z'))).toBe('2026-03-01');
});

it('uses inclusive aging boundaries and does not assume payment terms', () => {
  const end = '2026-05-01';
  const buckets = [-1, 0, 1, 30, 31, 60, 61, 90, 91].map((days) =>
    aging(
      new Date(Date.parse(end) - days * 86400000).toISOString().slice(0, 10),
      end,
    ),
  );
  expect(buckets).toEqual([
    'Current',
    'Current',
    '1-30',
    '1-30',
    '31-60',
    '31-60',
    '61-90',
    '61-90',
    '91+',
  ]);
  expect(aging(null, end)).toBe('Unscheduled');
});
