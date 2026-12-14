import { Order } from '../entities/order.entity';

const cents = (value: number) => Math.round(Number(value || 0) * 100);
const format = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' });
export const businessDay = (date: Date) => format.format(date);

export function aging(due: string | null, end: string) {
  if (!due) return 'Unscheduled';
  const days = (Date.parse(end) - Date.parse(due)) / 86400000;
  return days <= 0
    ? 'Current'
    : days <= 30
      ? '1-30'
      : days <= 60
        ? '31-60'
        : days <= 90
          ? '61-90'
          : '91+';
}

type Economics = { revenue: number; cost: number; commission: number };
type Entry = {
  date: string;
  series: string;
  orderId: string;
  kind: 'Order' | 'Receipt';
  debit: number;
  credit: number;
  method: string;
  reference: string;
  officer: string;
  balance: number;
};
type Invoice = {
  id: string;
  series: string;
  date: string;
  due: string | null;
  bucket: string;
  total: number;
  paid: number;
  balance: number;
  term: string;
  status: string;
  difference: number;
  version: string;
};
type Statement = {
  id: string;
  customer: string;
  phone: string;
  opening: number;
  billed: number;
  collected: number;
  closing: number;
  credit: number;
  revenue: number;
  cost: number;
  commission: number;
  profit: number;
  ledger: Entry[];
  invoices: Invoice[];
};

export function statements(
  orders: Order[],
  start: string,
  end: string,
  officers: Map<string, string>,
  economics: (order: Order) => Economics,
) {
  const groups = new Map<string, Statement>();
  for (const o of orders) {
    const date = businessDay(o.orderDate);
    const term = o.paymentTerm?.[0];
    const amount = date <= end ? cents(o.grandTotal) : 0;
    const receipts = (term?.transactions ?? []).filter(
      (t) => t.status?.toLowerCase() === 'paid',
    );
    const difference =
      cents(term?.totalAmount) -
      receipts.reduce((sum, t) => sum + cents(t.amount), 0);
    const g: Statement = groups.get(o.customerId) ?? {
      id: o.customerId,
      customer: o.customer.company || o.customer.fullName,
      phone: o.customer.phone,
      opening: 0,
      billed: 0,
      collected: 0,
      closing: 0,
      credit: 0,
      revenue: 0,
      cost: 0,
      commission: 0,
      profit: 0,
      ledger: [],
      invoices: [],
    };
    const base = { series: o.series, orderId: o.id, balance: 0 };
    if (date < start) g.opening += amount;
    else if (date <= end) {
      g.billed += amount;
      g.ledger.push({
        ...base,
        date,
        kind: 'Order',
        debit: amount / 100,
        credit: 0,
        method: '',
        reference: '',
        officer: '',
      });
      const e = economics(o);
      g.revenue += cents(e.revenue);
      g.cost += cents(e.cost);
      g.commission += cents(e.commission);
    }
    let paid = 0,
      active = date >= start && date <= end;
    for (const t of receipts) {
      const day = businessDay(t.date);
      if (day > end) continue;
      const value = cents(t.amount);
      paid += value;
      if (day < start) g.opening -= value;
      else {
        active = true;
        g.collected += value;
        const actor = o.handoff?.receiptActors?.[t.id];
        g.ledger.push({
          ...base,
          date: day,
          kind: 'Receipt',
          debit: 0,
          credit: value / 100,
          method: t.paymentMethod,
          reference: t.reference,
          officer: actor ? officers.get(actor) || actor : 'Unrecorded',
        });
      }
    }
    const balance = amount - paid;
    if (!active && !balance && (!difference || date > end)) continue;
    const changes = o.handoff?.dueDates ?? [];
    const due =
      changes.filter((c) => businessDay(new Date(c.at)) <= end).pop()?.date ??
      null;
    if (term?.creditTerm === 'full_credit') g.credit += Math.max(0, balance);
    g.invoices.push({
      id: o.id,
      series: o.series,
      date,
      due,
      version: changes[changes.length - 1]?.at || '',
      bucket:
        balance > 0 ? aging(due, end) : balance < 0 ? 'Advance' : 'Settled',
      total: amount / 100,
      paid: paid / 100,
      balance: balance / 100,
      term: term?.creditTerm || '',
      status: o.status,
      difference: difference / 100,
    });
    groups.set(g.id, g);
  }
  return [...groups.values()]
    .map((g) => {
      let running = g.opening;
      g.ledger.sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.kind.localeCompare(b.kind) ||
          a.series.localeCompare(b.series) ||
          a.reference.localeCompare(b.reference),
      );
      for (const entry of g.ledger) {
        running += cents(entry.debit) - cents(entry.credit);
        entry.balance = running / 100;
      }
      return {
        ...g,
        opening: g.opening / 100,
        billed: g.billed / 100,
        collected: g.collected / 100,
        closing: running / 100,
        credit: g.credit / 100,
        revenue: g.revenue / 100,
        cost: g.cost / 100,
        commission: g.commission / 100,
        profit: (g.revenue - g.cost - g.commission) / 100,
      };
    })
    .sort((a, b) => b.closing - a.closing);
}
