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

type CustomCosts = {
  costOverride?: number | null;
  costBreakdown?: {name:string;amount:number}[] | null;
};

export function resolveCosts(line: CustomCosts, role:string, previous?:CustomCosts) {
  const entries = line.costBreakdown === undefined ? previous?.costBreakdown : line.costBreakdown;
  if (!entries) {
    if (role !== 'ADMIN' && previous?.costBreakdown)
      throw new ForbiddenException('Only an administrator can remove a cost breakdown.');
    return {costBreakdown:null, costOverride:lineOverride(line.costOverride,role,previous?.costOverride)};
  }
  if (!Array.isArray(entries) || !entries.length || entries.length > 100)
    throw new BadRequestException('Enter between 1 and 100 costs per line.');
  let cents = 0;
  const costBreakdown = entries.map(entry=>{
    const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
    const amount = entry?.amount;
    if (!name || name.length > 100 || !Number.isFinite(amount) || amount <= 0 || Number(amount.toFixed(2)) !== amount)
      throw new BadRequestException('Each cost needs a name and positive ETB amount with up to two decimal places.');
    cents += Math.round(amount * 100);
    return {name,amount};
  });
  if (!Number.isSafeInteger(cents)) throw new BadRequestException('Line cost is too large.');
  if (role !== 'ADMIN' && JSON.stringify(costBreakdown)!==JSON.stringify(previous?.costBreakdown))
    throw new ForbiddenException('Only an administrator can change the cost breakdown.');
  return {costBreakdown,costOverride:lineOverride(cents/100,role,previous?.costOverride)};
}
