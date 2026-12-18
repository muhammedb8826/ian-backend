import { BadRequestException } from '@nestjs/common';

const categories = [
  'Material',
  'Labor',
  'Machine',
  'Electricity',
  'Overhead',
  'Waste',
];
const bases = ['output', 'piece', 'line', 'minutes', 'percent', 'perimeter'];
export interface Rule {
  category: string;
  name: string;
  basis: string;
  quantity: number;
  rate: number;
}

export function validateRules(input: unknown): Rule[] {
  if (!Array.isArray(input) || input.length > 80)
    throw new BadRequestException('Expected up to 80 cost lines');
  return input.map((r) => {
    if (
      !r ||
      !categories.includes(r.category) ||
      !bases.includes(r.basis) ||
      typeof r.name !== 'string' ||
      !r.name.trim() ||
      r.name.length > 100 ||
      ![r.quantity, r.rate].every(
        (n) => Number.isFinite(n) && n > 0 && n <= 1e9,
      ) ||
      (r.basis === 'percent' &&
        (r.category === 'Material' || r.quantity !== 1 || r.rate > 100))
    )
      throw new BadRequestException('Check cost names, rates and quantities');
    return {
      category: r.category,
      name: r.name.trim(),
      basis: r.basis,
      quantity: r.quantity,
      rate: r.rate,
    };
  });
}

export function estimate(
  rules: Rule[],
  materials: { name: string; cost: number }[],
  output: number,
  pieces: number,
  width: number,
  height: number,
) {
  if (
    ![output, pieces].every((n) => Number.isFinite(n) && n > 0) ||
    ![width, height].every((n) => Number.isFinite(n) && n >= 0)
  )
    throw new BadRequestException('Invalid output dimensions or quantity');
  if (rules.some((r) => r.basis === 'perimeter') && !(width && height))
    throw new BadRequestException('Enter width and height for edge costs');
  const money = (n: number) => Math.round(n * 100) / 100;
  const lines = materials.map((m) => ({
    category: 'Material',
    name: m.name,
    amount: money(m.cost * output),
  }));
  const factors = {
    output,
    piece: pieces,
    line: 1,
    minutes: output / 60,
    perimeter: 2 * (width + height) * pieces,
  };
  for (const r of rules) {
    if (r.basis !== 'percent')
      lines.push({
        category: r.category,
        name: r.name,
        amount: money(
          r.quantity * r.rate * factors[r.basis as keyof typeof factors],
        ),
      });
  }
  const base = lines.reduce(
    (s, l) => s + (l.category === 'Material' ? l.amount : 0),
    0,
  );
  for (const r of rules)
    if (r.basis === 'percent')
      lines.push({
        category: r.category,
        name: r.name,
        amount: money((base * r.rate) / 100),
      });
  const total = money(lines.reduce((s, l) => s + l.amount, 0));
  if (!Number.isSafeInteger(Math.round(total * 100)) || total < 0)
    throw new BadRequestException('Invalid production cost');
  return { lines, total, output };
}
