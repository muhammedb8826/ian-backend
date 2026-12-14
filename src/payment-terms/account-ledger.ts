import { BadRequestException, ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { PaymentMethod } from '../entities/payment-method.entity';
import { Purchase } from '../entities/purchase.entity';
import { businessDay } from '../reports/statement';
import { requirePaymentMethod } from '../common/payment-method';

export const supplierCredit = 'supplier-credit';
const cents = (v: unknown) => Math.round(Number(v) * 100);
export function validAmount(value: unknown, opening = false) {
  if (
    (typeof value !== 'string' && typeof value !== 'number') ||
    !/^\d{1,11}(\.\d{1,2})?$/.test(String(value)) ||
    (!opening && cents(value) <= 0)
  )
    throw new BadRequestException(
      'Enter a valid ETB amount with up to two decimal places',
    );
  return cents(value) / 100;
}
export async function addMovement(
  m: EntityManager,
  code: string,
  kind: string,
  amount: number,
  reference: string,
  actor: string,
  day: string,
  purchaseId: string | null = null,
) {
  try {
    await m.query(
      'INSERT INTO account_movements (code,kind,amount,reference,actor,day,purchaseId) VALUES (?,?,?,?,?,?,?)',
      [code, kind, amount, reference, actor, day, purchaseId],
    );
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY')
      throw new ConflictException('Reference already posted on this account');
    throw e;
  }
}
export async function postMovement(
  m: EntityManager,
  body: {
    code: string;
    kind: string;
    amount: number;
    reference: string;
    target?: string;
    purchaseId?: string;
  },
  actor: string,
) {
  const { kind, code, target, purchaseId } = body;
  const reference =
    typeof body.reference === 'string' ? body.reference.trim() : '';
  if (
    !reference ||
    reference.length > 120 ||
    !['Deposit', 'Withdrawal', 'Transfer', 'Supplier payment'].includes(kind)
  )
    throw new BadRequestException(
      'Enter a unique reference and transaction type',
    );
  const amount = validAmount(body.amount);
  await requirePaymentMethod(m, code);
  const day = businessDay(new Date());
  if (kind === 'Supplier payment') {
    if (!purchaseId || typeof purchaseId !== 'string')
      throw new BadRequestException('Choose a supplier invoice');
    const p = await m.findOne(Purchase, {
      where: { id: purchaseId },
      lock: { mode: 'pessimistic_write' },
    });
    if (
      !p ||
      p.paymentMethod !== supplierCredit ||
      ['void', 'cancelled', 'rejected', 'canceled'].includes(
        p.status.toLowerCase(),
      )
    )
      throw new ConflictException('No open supplier credit for this purchase');
    const [paid] = await m.query(
      'SELECT COALESCE(-SUM(amount),0) AS paid FROM account_movements WHERE purchaseId=?',
      [p.id],
    );
    if (cents(paid.paid) + cents(amount) > cents(p.amount))
      throw new ConflictException(
        'Payment exceeds outstanding supplier balance',
      );
    await addMovement(m, code, kind, -amount, reference, actor, day, p.id);
  } else {
    if (kind === 'Transfer') {
      if (!target || target === code)
        throw new BadRequestException('Choose a different destination account');
      await requirePaymentMethod(m, target);
      await addMovement(
        m,
        target,
        'Transfer in',
        amount,
        reference,
        actor,
        day,
      );
    }
    await addMovement(
      m,
      code,
      kind === 'Transfer' ? 'Transfer out' : kind,
      kind === 'Deposit' ? amount : -amount,
      reference,
      actor,
      day,
    );
  }
  return { reference };
}

type Entry = {
  id: string;
  code: string;
  kind: string;
  amount: number;
  reference: string;
  date: Date;
  document: string;
  party: string;
  actor: string;
  balance?: number;
};
export async function accountLedger(m: EntityManager) {
  const methods = await m.find(PaymentMethod, { order: { name: 'ASC' } });
  const profiles = await m.query('SELECT * FROM payment_accounts');
  const sales: Entry[] =
    await m.query(`SELECT CONCAT('R-',r.id) id,r.paymentMethod code,'Receipt' kind,r.amount,r.reference,r.date,r.createdAt posted,j.series document,
 COALESCE(NULLIF(c.company,''),c.fullName) party,JSON_UNQUOTE(JSON_EXTRACT(j.handoff, CONCAT('$.receiptActors."',r.id,'"'))) actor
 FROM payment_transactions r JOIN payment_terms t ON t.id=r.paymentTermId JOIN orders j ON j.id=t.orderId JOIN customers c ON c.id=j.customerId WHERE LOWER(r.status)='paid'`);
  const commissions: Entry[] =
    await m.query(`SELECT CONCAT('C-',t.id) id,t.paymentMethod code,'Commission' kind,-t.amount amount,t.reference,t.date,t.updatedAt posted,j.series document,'' party,NULL actor
 FROM commission_transactions t JOIN commissions c ON c.id=t.commissionId JOIN orders j ON j.id=c.orderId WHERE LOWER(t.status)='paid'`);
  const posted =
    await m.query(`SELECT CONCAT('M-',a.id) id,a.code,a.kind,a.amount,a.reference,a.posted,DATE_FORMAT(a.day,'%Y-%m-%d') day,a.actor,p.series document,v.fullName party
 FROM account_movements a LEFT JOIN purchases p ON p.id=a.purchaseId LEFT JOIN vendors v ON v.id=p.vendorId ORDER BY a.id`);
  const supplier =
    await m.query(`SELECT p.id,p.series,p.paymentMethod,p.orderDate,p.amount,v.fullName vendor,v.phone,
 COALESCE((SELECT -SUM(a.amount) FROM account_movements a WHERE a.purchaseId=p.id),0) paid
 FROM purchases p JOIN vendors v ON v.id=p.vendorId WHERE LOWER(p.status) NOT IN ('cancelled','canceled','void','rejected') ORDER BY p.orderDate DESC`);
  const receivables =
    await m.query(`SELECT j.id,j.series,j.orderDate,j.grandTotal amount,COALESCE(NULLIF(c.company,''),c.fullName) customer,c.phone,t.creditTerm,t.totalAmount paid,t.remainingAmount balance
 FROM payment_terms t JOIN orders j ON j.id=t.orderId JOIN customers c ON c.id=j.customerId
 WHERE j.adminApproval=1 AND t.remainingAmount>0 AND LOWER(j.status) NOT IN ('cancelled','canceled','void','rejected') ORDER BY j.orderDate DESC`);
  const entries = [
    ...[...sales, ...commissions].map((e) => ({
      ...e,
      day: businessDay(e.date),
    })),
    ...posted,
  ].sort((a, b) => a.day.localeCompare(b.day) || Number(a.posted)-Number(b.posted) || a.id.localeCompare(b.id));
  const users = await m.query('SELECT id,first_name,last_name,email FROM user');
  const names = new Map(
    users.map((u) => [
      u.id,
      [u.first_name, u.last_name].filter(Boolean).join(' ') || u.email,
    ]),
  );
  const accounts = methods.map((method) => {
    const profile = profiles.find((p) => p.code === method.code);
    return {
      ...method,
      kind: profile?.kind || 'Other',
      bank: profile?.bank,
      holder: profile?.holder,
      accountNumber: profile?.accountNumber,
      configured: !!profile,
      opening: Number(profile?.opening || 0),
      incoming: 0,
      outgoing: 0,
      balance: Number(profile?.opening || 0),
    };
  });
  const index = new Map(accounts.map((a) => [a.code, a]));
  for (const row of entries) {
    row.amount = cents(row.amount) / 100;
    row.actor = names.get(row.actor) || row.actor || 'Unrecorded';
    const a = index.get(row.code);
    if (!a) continue;
    if (row.amount > 0)
      a.incoming = (cents(a.incoming) + cents(row.amount)) / 100;
    else a.outgoing = (cents(a.outgoing) - cents(row.amount)) / 100;
    a.balance = (cents(a.balance) + cents(row.amount)) / 100;
    row.balance = a.balance;
  }
  return {
    accounts,
    entries: entries.reverse(),
    receivables,
    payables: supplier
      .filter((p) => p.paymentMethod === supplierCredit)
      .map((p) => ({
        ...p,
        paid: Number(p.paid),
        balance: (cents(p.amount) - cents(p.paid)) / 100,
      })),
    unverified: supplier.filter(
      (p) => p.paymentMethod !== supplierCredit && !Number(p.paid),
    ),
  };
}
