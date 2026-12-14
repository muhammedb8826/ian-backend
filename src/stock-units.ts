export const measurement = {
  type: 'decimal' as const,
  precision: 18,
  scale: 6,
  transformer: {
    to: (v: number) => v,
    from: (v: unknown) => (v == null ? v : Number(v)),
  },
};
export const roundUnits = (value: number) => Math.round(value * 1e6) / 1e6;

// Subtract cumulative usage so rounding across partial runs always settles on the line total.
export function consumption(
  total: number,
  ordered: number,
  before: number,
  after: number,
) {
  return roundUnits(
    roundUnits((total * after) / ordered) -
      roundUnits((total * before) / ordered),
  );
}
