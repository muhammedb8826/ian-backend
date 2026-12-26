import { purchaseFields, convertStock } from '../stock-conversion';
import { roundUnits } from '../stock-units';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreatePurchaseItemDto } from './dto/create-purchase-item.dto';
import { UpdatePurchaseItemDto } from './dto/update-purchase-item.dto';
import { PurchaseItems } from 'src/entities/purchase-item.entity';
import { Item } from 'src/entities/item.entity';

@Injectable()
export class PurchaseItemsService {
  constructor(
    @InjectRepository(PurchaseItems)
    private purchaseItemRepository: Repository<PurchaseItems>,
    @InjectRepository(Item)
    private itemRepository: Repository<Item>,
  ) {}

  async create(createPurchaseItemDto: CreatePurchaseItemDto) {
    try {
      const purchaseItem = this.purchaseItemRepository.create({
        purchaseId: createPurchaseItemDto.purchaseId,
        itemId: createPurchaseItemDto.itemId,
        uomId: createPurchaseItemDto.uomId,
        ...(await purchaseFields(
          this.purchaseItemRepository.manager,
          createPurchaseItemDto,
        )),
        unitPrice: parseFloat(createPurchaseItemDto.unitPrice.toString()),
        amount: parseFloat(createPurchaseItemDto.amount.toString()),
        description: createPurchaseItemDto.description,
      });

      return await this.purchaseItemRepository.save(purchaseItem);
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      console.error('Error creating purchase item:', error);

      if (error.code === 'ER_DUP_ENTRY') {
        throw new ConflictException(
          'Unique constraint failed. Please check your data.',
        );
      }

      throw new Error(`An unexpected error occurred: ${error.message}`);
    }
  }

  async findAllPurchaseItems(
    skip: number,
    take: number,
    search?: string,
    startDate?: string,
    endDate?: string,
    item?: string,
    status?: string,
  ) {
    const queryBuilder = this.purchaseItemRepository
      .createQueryBuilder('purchaseItem')
      .leftJoinAndSelect('purchaseItem.purchase', 'purchase')
      .leftJoinAndSelect('purchase.vendor', 'vendor')
      .leftJoinAndSelect('purchaseItem.uoms', 'uoms')
      .leftJoinAndSelect('purchaseItem.item', 'item')
      .leftJoinAndSelect('purchaseItem.purchaseItemNotes', 'purchaseItemNotes')
      .leftJoinAndSelect('purchaseItemNotes.user', 'user')
      .orderBy('purchaseItem.createdAt', 'DESC')
      .addOrderBy('purchaseItem.id', 'DESC')
      .skip(+skip)
      .take(+take);

    if (search) {
      queryBuilder.andWhere(
        '(LOWER(purchase.series) LIKE LOWER(:search) OR LOWER(vendor.fullName) LIKE LOWER(:search) OR LOWER(vendor.email) LIKE LOWER(:search) OR LOWER(vendor.phone) LIKE LOWER(:search))',
        { search: `%${search}%` },
      );
    }

    if (startDate)
      queryBuilder.andWhere('purchase.orderDate >= :startDate', {
        startDate: startDate,
      });
    if (endDate)
      queryBuilder.andWhere(
        'purchase.orderDate < DATE_ADD(DATE(:endDate), INTERVAL 1 DAY)',
        { endDate: endDate },
      );

    if (item) {
      queryBuilder.andWhere('LOWER(item.name) LIKE LOWER(:item)', {
        item: `%${item}%`,
      });
    }

    if (status) {
      queryBuilder.andWhere('purchaseItem.status = :status', { status });
    }

    const [purchaseItems, total] = await queryBuilder.getManyAndCount();

    // Calculate total amount sum
    const totalAmountSum = purchaseItems.reduce(
      (sum, item) => sum + item.unitPrice,
      0,
    );

    return {
      purchaseItems,
      total,
      totalAmountSum,
    };
  }

  async findAll(purchaseId: string) {
    const purchaseItems = await this.purchaseItemRepository.find({
      where: { purchaseId },
      relations: {
        purchase: true,
        item: true,
        purchaseItemNotes: {
          user: true,
        },
      },
    });

    return purchaseItems;
  }

  async update(id: string, dto: UpdatePurchaseItemDto) {
    return this.purchaseItemRepository.manager.transaction(async (m) => {
      const lock = { mode: 'pessimistic_write' as const };
      const line = await m.findOne(PurchaseItems, { where: { id }, lock });
      if (!line) throw new NotFoundException('Purchase line not found');
      const next = dto.status ?? line.status;
      const transitions: Record<string, string[]> = {
        Purchased: ['Approved', 'Returned', 'Received', 'Cancelled'],
        Approved: ['Received', 'Cancelled', 'Returned'],
        Returned: ['Purchased', 'Approved', 'Cancelled'],
        Received: ['Cancelled'],
        Cancelled: [],
      };
      if (next === line.status && next !== 'Purchased') return line;
      if (next !== line.status && !transitions[line.status]?.includes(next))
        throw new ConflictException('Invalid purchase transition');
      if (next !== 'Cancelled') {
        // Receive the saved quantity, even if a stale notification carries old values.
        const quantity =
          next === 'Purchased' ? dto.quantity ?? line.quantity : line.quantity;
        const purpose = next === 'Returned' ? undefined : 'purchase';
        Object.assign(line, await convertStock(m, { ...line, quantity }, undefined, purpose));
        if (next === 'Purchased' && dto.unitPrice != null)
          line.unitPrice = Number(dto.unitPrice);
        line.amount = Number((line.quantity * line.unitPrice).toFixed(2));
      }
      const delta =
        next === 'Received'
          ? line.unit
          : line.status === 'Received'
            ? -line.unit
            : 0;
      if (delta) {
        const item = await m.findOneOrFail(Item, {
          where: { id: line.itemId },
          lock,
        });
        const quantity = roundUnits(item.quantity + delta);
        if (quantity < 0)
          throw new ConflictException('Cannot reverse stock already used');
        await m.update(Item, item.id, { quantity });
      }
      line.status = next;
      await m.save(line);
      return m.findOne(PurchaseItems, {
        where: { id },
        relations: { purchaseItemNotes: true },
      });
    });
  }

  async remove(id: string) {
    return this.purchaseItemRepository.manager.transaction(async (m) => {
      const line = await m.findOne(PurchaseItems, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!line) throw new NotFoundException('Purchase line not found');
      if (line.status !== 'Purchased')
        throw new ConflictException('Posted lines cannot be deleted');
      return m.remove(line);
    });
  }
}
