import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Customer } from '../entities/customer.entity';
import { CreditTerm } from '../enums/credit-term.enum';

const cents = (n: number) => Math.round(Number(n) * 100);
export async function creditSummary(
  m: EntityManager,
  id: string,
  lock = false,
  exclude = '',
) {
  if (
    lock &&
    !(await m.findOne(Customer, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    }))
  )
    throw new NotFoundException('Customer not found');
  const [approval] = await m.query(
    'SELECT amount FROM customer_credit_approvals WHERE customerId=? ORDER BY id DESC LIMIT 1',
    [id],
  );
  const [row] = await m.query(
    `SELECT SUM(GREATEST(0,ROUND(t.remainingAmount,2))) AS used
 FROM payment_terms t JOIN orders o ON o.id=t.orderId
 WHERE o.customerId=? AND o.id<>? AND t.creditTerm=? AND o.status NOT IN ('Cancelled','Void')`,
    [id, exclude, CreditTerm.FULL_CREDIT],
  );
  const limit = Number(approval?.amount || 0),
    used = Number(row.used || 0);
  return {
    limit,
    used,
    available: Math.max(0, cents(limit) - cents(used)) / 100,
  };
}

export async function approveCredit(
  m: EntityManager,
  id: string,
  amount: number,
  user: { id: string; roles: string },
) {
  const cap =
    user.roles === 'ADMIN' ? 300000 : user.roles === 'SUPERVISOR' ? 100000 : 0;
  if (!cap)
    throw new ForbiddenException('Supervisor or administrator required');
  if (
    !Number.isFinite(amount) ||
    amount < 0 ||
    amount > cap ||
    Number(amount.toFixed(2)) !== amount
  )
    throw new BadRequestException(
      'Enter a credit limit from 0 to ' +
        cap +
        ' ETB with up to two decimal places',
    );
  const current = await creditSummary(m, id, true);
  if (current.limit > cap)
    throw new ForbiddenException(
      'Only an administrator can change this credit line',
    );
  if (amount > 0 && amount < current.used)
    throw new ConflictException(
      'Outstanding credit is ETB ' +
        current.used +
        '. Set zero to suspend new credit.',
    );
  await m.query(
    'INSERT INTO customer_credit_approvals(customerId,amount,actorId,actorRole) VALUES (?,?,?,?)',
    [id, amount, user.id, user.roles],
  );
  return creditSummary(m, id);
}

// Serialize new commitments on the customer row. READ COMMITTED sees previous reservations after waiting.
export async function checkCredit(
  m: EntityManager,
  id: string,
  term: string,
  due: number,
  orderId = '',
) {
  if (term !== CreditTerm.FULL_CREDIT || due <= 0) return;
  const { available } = await creditSummary(m, id, true, orderId);
  if (!Number.isFinite(due) || cents(due) > cents(available))
    throw new ConflictException(
      'Credit limit exceeded. Available ETB ' +
        available.toFixed(2) +
        ', required ETB ' +
        Number(due).toFixed(2) +
        '.',
    );
}
