import { describe, expect, it } from '@jest/globals';
import { EntityManager } from 'typeorm';
import { convertStock, purchaseFields } from '../stock-conversion';
import { requireSellableLines } from './eligibility';

describe('Independent item eligibility', () => {
  it.each([[true,true],[true,false],[false,true],[false,false]])(
    'sold=%s purchased=%s', async (sold, purchased) => {
      const item = {
        id: '1', name: 'Banner', can_be_sold: sold, can_be_purchased: purchased,
        unitCategory: { uoms: [{ id: 'pc', baseUnit: true, conversionRate: 1 }] },
      };
      const manager = {
        find: async () => [item], findOne: async () => item,
      } as unknown as EntityManager;
      const line = { itemId: item.id, uomId: 'pc', quantity: 2 };
      const sale = requireSellableLines(manager, [line]);
      if (sold) await expect(sale).resolves.toBeUndefined();
      else await expect(sale).rejects.toThrow('Banner cannot be sold');
      const purchase = purchaseFields(manager, line);
      if (purchased) await expect(purchase).resolves.toMatchObject({ unit: 2 });
      else await expect(purchase).rejects.toThrow('Banner cannot be purchased');
      await expect(convertStock(manager, line)).resolves.toMatchObject({ unit: 2 });
    },
  );
});
