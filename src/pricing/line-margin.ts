import { BadRequestException, ForbiddenException } from '@nestjs/common';

export function lineOverride(value: unknown, role: string, previous: unknown = null) {
  const cost = value === undefined ? previous : value;
  if (role !== 'ADMIN' && (cost == null ? previous != null : previous == null || Number(cost) !== Number(previous)))
    throw new ForbiddenException('Only an administrator can change a line cost.');
  if (cost == null) return null;
  const amount = Number(cost);
  if (!(amount > 0) || !Number.isFinite(amount) || Number(amount.toFixed(2)) !== amount)
    throw new BadRequestException('Enter a positive line cost with up to two decimal places.');
  return amount;
}

type Line = { totalAmount?: unknown };
export function netShare(lines: Line[], grand: unknown, tax: unknown) {
  const sum = lines.reduce((total, line) => total + Number(line.totalAmount), 0);
  const net = Number(grand) - Number(tax ?? 0);
  if (!(sum > 0 && net > 0 && Number.isFinite(sum + net)))
    throw new BadRequestException('Check the line amounts, tax and document total.');
  return Math.min(1, net / sum);
}

export function checkMargin(role: string, amount: unknown, cost: number, share: number) {

  const revenue = Number(amount) * share;
  if (!(revenue > 0 && cost >= 0 && Number.isFinite(cost + revenue)))
    throw new BadRequestException('Check the line cost and selling price.');
  const below = revenue * 0.7 + 1e-8 < cost;
  if (role !== 'ADMIN' && below)
    throw new ForbiddenException('Each line needs at least 30% gross margin. Raise the line amount to ETB ' +
      (Math.ceil(cost * 100 / (0.7 * share) - 1e-8) / 100).toFixed(2) + ' or ask an administrator to approve a lower price.');
  return below;
}
