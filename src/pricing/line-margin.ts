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

export function quoteMarkup(value:unknown) {
  if (value == null || value === '') return null;
  const markup=Number(value);
  if (!Number.isFinite(markup) || markup<0 || markup>=1000000 || Number(markup.toFixed(2))!==markup)
    throw new BadRequestException('Enter a markup between 0 and 999999.99%.');
  return markup;
}

type CustomCosts = {
  mergeStandardCost?:boolean;
  costOverride?: number | null;
  costBreakdown?: {name:string;amount:number;quantity?:number;unitCost?:number}[] | null;
};

// A supervisor may resize an approved breakdown, but cannot change rates or
// quantities independently of the server-verified change in order size.
export function resizeApprovedCosts(previous:CustomCosts, original:number, current:number):CustomCosts {
  if (!(original>0 && current>0 && Number.isFinite(current/original)))
    throw new BadRequestException('Check the line quantity and units.');
  if (original===current || previous.costOverride==null) return previous;
  const ratio=current/original;
  const costBreakdown=previous.costBreakdown?.map(p=>{
    const quantity=Math.round((p.quantity??1)*ratio*10000)/10000;
    const unitCost=p.unitCost??p.amount;
    const amount=Math.round(Math.round(quantity*10000)*Math.round(unitCost*100)/10000)/100;
    return {name:p.name,amount,quantity,unitCost};
  })??null;
  const costOverride=costBreakdown
    ? costBreakdown.reduce((sum,p)=>sum+Math.round(p.amount*100),0)/100
    : Math.round(Number(previous.costOverride)*ratio*100)/100;
  return {mergeStandardCost:previous.mergeStandardCost,costOverride,costBreakdown};
}

export function resolveCosts(line: CustomCosts, role:string, previous?:CustomCosts) {
  const mergeStandardCost = line.mergeStandardCost === undefined ? previous?.mergeStandardCost ?? false : line.mergeStandardCost;
  if (typeof mergeStandardCost !== 'boolean')
    throw new BadRequestException('Choose a valid cost mode.');
  if (role !== 'ADMIN' && mergeStandardCost !== (previous?.mergeStandardCost ?? false))
    throw new ForbiddenException('Only an administrator can change the cost mode.');
  const entries = line.costBreakdown === undefined ? previous?.costBreakdown : line.costBreakdown;
  if (!entries) {
    if (mergeStandardCost) throw new BadRequestException('Add custom costs to combine with the standard BOM.');
    if (role !== 'ADMIN' && previous?.costBreakdown)
      throw new ForbiddenException('Only an administrator can remove a cost breakdown.');
    return {mergeStandardCost,costBreakdown:null, costOverride:lineOverride(line.costOverride,role,previous?.costOverride)};
  }
  if (!Array.isArray(entries) || !entries.length || entries.length > 100)
    throw new BadRequestException('Enter between 1 and 100 costs per line.');
  let cents = 0;
  const costBreakdown = entries.map(entry=>{
    const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
    // Existing rows have only a description and a flat amount.
    const legacy = entry?.quantity === undefined && entry?.unitCost === undefined;
    const quantity = legacy ? 1 : entry?.quantity;
    const unitCost = legacy ? entry?.amount : entry?.unitCost;
    if (!(quantity > 0 && unitCost > 0) || !Number.isFinite(quantity) || !Number.isFinite(unitCost)
        || Number(quantity.toFixed(4)) !== quantity || Number(unitCost.toFixed(2)) !== unitCost)
      throw new BadRequestException('Enter a positive quantity (up to four decimals) and unit cost (up to two decimals).');
    const scaled = Math.round(quantity * 10000) * Math.round(unitCost * 100);
    if (!Number.isSafeInteger(scaled)) throw new BadRequestException('Cost is too large.');
    const amount = Math.round(scaled / 10000) / 100;
    if (!name || name.length > 100 || !Number.isFinite(amount) || amount <= 0 || Number(amount.toFixed(2)) !== amount)
      throw new BadRequestException('Each cost needs a name and positive ETB amount with up to two decimal places.');
    cents += Math.round(amount * 100);
    return legacy ? {name,amount} : {name,amount,quantity,unitCost};
  });
  if (!Number.isSafeInteger(cents)) throw new BadRequestException('Line cost is too large.');
  if (role !== 'ADMIN' && JSON.stringify(costBreakdown)!==JSON.stringify(previous?.costBreakdown))
    throw new ForbiddenException('Only an administrator can change the cost breakdown.');
  return {mergeStandardCost,costBreakdown,costOverride:lineOverride(cents/100,role,previous?.costOverride)};
}

// Keep the custom subtotal separate so repeated saves never add the BOM twice.
export async function effectiveLineCost(custom:number|null, merge:boolean, standard:()=>Promise<number>) {
  if (custom != null && !merge) return custom;
  const base = await standard();
  if (!merge) return base;
  if (!(base > 0) || !Number.isFinite(base))
    throw new BadRequestException('Configure a standard cost before combining it with custom costs.');
  return (Math.round(base*100) + Math.round(custom*100))/100;
}
