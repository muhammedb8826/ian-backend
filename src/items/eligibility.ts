import { ConflictException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { Item } from '../entities/item.entity';

export async function requireSellableLines(
  manager: EntityManager,
  lines: { itemId: string }[],
) {
  const ids = [...new Set(lines.map(line => line.itemId))];
  const items = await manager.find(Item, {
    where: { id: In(ids) },
    select: ['id', 'name', 'can_be_sold'],
  });
  const byId = new Map(items.map(item => [item.id, item]));
  for (const id of ids) {
    const item = byId.get(id);
    if (!item) throw new ConflictException('Select an existing item');
    if (item.can_be_sold !== true)
      throw new ConflictException(item.name + ' cannot be sold');
  }
}
