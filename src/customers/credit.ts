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
    'SELECT l.id,l.name,l.amount,l.blocked FROM customer_credit_approvals a LEFT JOIN credit_levels l ON l.id=a.levelId WHERE a.customerId=? ORDER BY a.id DESC LIMIT 1' +
      (lock ? ' FOR UPDATE' : ''),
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
    levelId: approval?.id ?? null,
    level: approval?.name ?? null,
    blocked: !!approval?.blocked,
    limit,
    used,
    available: approval?.blocked
      ? 0
      : Math.max(0, cents(limit) - cents(used)) / 100,
  };
}

export async function approveCredit(
  m: EntityManager,
  id: string,
  levelId: number | null,
  user: { id: string; roles: string },
) {
  const cap =
    user.roles === 'ADMIN' ? 300000 : user.roles === 'SUPERVISOR' ? 100000 : 0;
  if (!cap)
    throw new ForbiddenException('Supervisor or administrator required');
  if(levelId!==null && !Number.isInteger(levelId)) throw new BadRequestException('Select a credit level');
  const current = await creditSummary(m, id, true);
  const [level] =
    levelId === null
      ? []
      : await m.query('SELECT * FROM credit_levels WHERE id=? FOR UPDATE', [
          levelId,
        ]);
  if (
    levelId !== null &&
    (!Number.isInteger(levelId) || !level || level.blocked)
  )
    throw new BadRequestException('Select an active credit level');
  const amount = Number(level?.amount || 0);
  if (
    amount > cap ||
    (current.blocked && user.roles !== 'ADMIN')
  )
    throw new ForbiddenException('Administrator approval required');
  if (current.limit > cap)
    throw new ForbiddenException(
      'Only an administrator can change this credit line',
    );
  if (amount > 0 && amount < current.used)
    throw new ConflictException(
      'Outstanding credit is ETB ' +
        current.used +
        '. Remove the level to suspend credit.',
    );
  await m.query(
    'INSERT INTO customer_credit_approvals(customerId,amount,actorId,actorRole,levelId) VALUES (?,?,?,?,?)',
    [id, amount, user.id, user.roles, levelId],
  );
  return creditSummary(m, id);
}

export async function saveLevel(
  m: EntityManager,
  body: { id?: number; name: string; limit: number; blocked: boolean },
  actor: { id: string; roles: string },
) {
  if (actor.roles !== 'ADMIN')
    throw new ForbiddenException('Administrator required');
  const { id, name, limit, blocked } = body;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 80 ||
    typeof blocked !== 'boolean' ||
    !Number.isFinite(limit) ||
    limit <= 0 ||
    limit > 300000 ||
    Number(limit.toFixed(2)) !== limit
  )
    throw new BadRequestException(
      'Enter a level name and a limit of up to ETB 300,000',
    );
  const values = [name.trim(), limit, blocked, actor.id];
  try {
    if (id !== undefined) {
      if (
        !Number.isInteger(id) ||
        !(await m.query('SELECT id FROM credit_levels WHERE id=?', [id])).length
      )
        throw new NotFoundException('Level not found');
      await m.query(
        'UPDATE credit_levels SET name=?, amount=?, blocked=?,updatedBy=? WHERE id=?',
        [...values, id],
      );
      return { id };
    }
    const result = await m.query(
      'INSERT INTO credit_levels(name,amount,blocked,updatedBy) VALUES (?,?,?,?)',
      values,
    );
    return { id: result.insertId };
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY')
      throw new ConflictException('Level name already exists');
    throw error;
  }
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
