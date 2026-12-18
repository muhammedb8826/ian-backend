import {describe, it, expect, jest} from '@jest/globals';
import { estimate, validateRules } from './production-cost';
import { PricingController } from './pricing.controller';
import { PricingService } from './pricing.service';
import { ForbiddenException } from '@nestjs/common';

describe('Production costing', () => {
  const rules = validateRules(
    [
      ['Labor', 'Operator', 'minutes', 6, 100],
      ['Machine', 'Printer', 'minutes', 6, 300],
      ['Labor', 'Finishing', 'minutes', 3, 80],
      ['Electricity', 'Power', 'output', 0.5, 8],
      ['Overhead', 'Maintenance', 'output', 1, 5],
      ['Overhead', 'Factory', 'output', 1, 8],
      ['Waste', 'Trim', 'output', 1, 6],
    ].map(([category, name, basis, quantity, rate]) => ({
      category,
      name,
      basis,
      quantity,
      rate,
    })),
  );
  it('costs 6 sqm without double counting quantity', () => {
    const result = estimate(
      rules,
      [
        { name: 'Media', cost: 120 },
        { name: 'Ink', cost: 30 },
        { name: 'Cleaning', cost: 3 },
      ],
      6,
      1,
      3,
      2,
    );
    expect(result.total).toBe(1320);
  });
  it('separates line, piece, perimeter and material-only percentages', () => {
    const basis = ['line', 'piece', 'perimeter', 'percent'];
    const items = validateRules(
      basis.map((b) => ({
        basis: b,
        category: 'Overhead',
        name: b,
        quantity: 1,
        rate: 10,
      })),
    );
    expect(
      estimate(items, [{ name: 'Banner', cost: 100 }], 12, 2, 3, 2).lines.map(
        (l) => l.amount,
      ),
    ).toEqual([1200, 10, 20, 200, 120]);
  });
  it('rejects invalid and negative costs', () => {
    for (const rate of [-1, Infinity, NaN, '1'])
      expect(() => validateRules([{ ...rules[0], rate }])).toThrow();
    expect(() => estimate([], [], 0, 1, 0, 0)).toThrow();
  });
  it('reserves reading for supervisors and admins and writing for admins', () => {
    const service = {
      productionCost: jest.fn(),
      saveProductionCost: jest.fn(),
    };
    const controller = new PricingController(
      service as unknown as PricingService,
    );
    const req = (roles: string) => ({ user: { id: 'a', roles } });
    for (const role of ['RECEPTION', 'FINANCE', 'OPERATOR', 'DESIGNER'])
      expect(() => controller.productionCost(req(role), 'p', {})).toThrow(
        ForbiddenException,
      );
    for (const role of ['ADMIN', 'SUPERVISOR'])
      controller.productionCost(req(role), 'p', {});
    expect(() =>
      controller.saveProductionCost(req('SUPERVISOR'), 'p', rules),
    ).toThrow(ForbiddenException);
    controller.saveProductionCost(req('ADMIN'), 'p', rules);
    expect(service.productionCost).toHaveBeenCalledTimes(2);
    expect(service.saveProductionCost).toHaveBeenCalledTimes(1);
  });
  it('normalizes centimetres for panel counts and edge lengths', async () => {
    const manager = {
      findOne: async () => ({
        unitCategory: {
          constant: true,
          uoms: [
            { id: 'm', baseUnit: true, conversionRate: 1 },
            { id: 'cm', conversionRate: 0.01 },
          ],
        },
      }),
    };
    const service = new PricingService(
      {
        manager,
        findOneByOrFail: async () => ({ itemId: 'a', width: 3, height: 2 }),
      } as any,
      null as any,
      null as any,
    );
    jest
      .spyOn(service, 'standardCostPreview')
      .mockResolvedValue({ lines: [], warnings: [] } as any);
    const result = await service.productionCost(
      'p',
      { uomId: 'cm', quantity: '2', width: '300', height: '200' },
      [{ ...rules[0], basis: 'perimeter', quantity: 1, rate: 1 }],
    );
    expect(result.output).toBe(2);
    expect(result.total).toBe(20);
  });
});
