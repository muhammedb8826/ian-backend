import { convertStock } from '../stock-conversion';
import { roundUnits } from '../stock-units';
import { requestFields } from './request-fields';
import { Sale } from '../entities/sale.entity';
import { SalesItemNote } from '../entities/sales-item-note.entity';
import { allowPerm, Staff } from '../orders/handoff';
import {
  ForbiddenException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateSaleItemDto } from './dto/create-sale-item.dto';
import { UpdateSaleItemDto } from './dto/update-sale-item.dto';
import { SaleItems } from 'src/entities/sale-item.entity';
import { Item } from 'src/entities/item.entity';
import { OperatorStock } from 'src/entities/operator-stock.entity';

@Injectable()
export class SaleItemsService {
  constructor(
    @InjectRepository(SaleItems)
    private readonly saleItemRepository: Repository<SaleItems>,
  ) {}

  async create(createSaleItemDto: CreateSaleItemDto) {
    return this.saleItemRepository.save(
      this.saleItemRepository.create(
        await requestFields(this.saleItemRepository.manager,createSaleItemDto, createSaleItemDto.saleId),
      ),
    );
  }

  async findAll(saleId: string) {
    const saleItems = await this.saleItemRepository.find({
      where: { saleId },
      relations: ['sale', 'item', 'saleItemNotes', 'saleItemNotes.user'],
    });
    return saleItems;
  }

  async update(id: string, dto: UpdateSaleItemDto, actor: Staff) {
    const status = dto.status;
    if (status === 'Stocked-out') allowPerm(actor, 'jobs.issue');
    else if (status === 'Cancelled') allowPerm(actor, 'jobs.returnStock');
    else allowPerm(actor, 'store_requests.manage');

    return this.saleItemRepository.manager.transaction(async (manager) => {
      const lock = { mode: 'pessimistic_write' as const };
      const line = await manager.findOne(SaleItems, { where: { id }, lock });
      if (!line) throw new NotFoundException('Request line not found');
      const issue = status === 'Stocked-out';
      const returning = status === 'Cancelled' && line.status === 'Stocked-out';
      const allowed = {
        Requested: ['Approved', 'Rejected', 'Stocked-out'],
        Approved: ['Stocked-out', 'Cancelled'],
        Rejected: ['Approved'],
        Cancelled: ['Approved', 'Rejected'],
        'Stocked-out': ['Cancelled'],
      };
      if (!allowed[line.status]?.includes(status))
        throw new ConflictException(
          'Invalid stock transition from ' + line.status + ' to ' + status,
        );
      if (issue || returning) {
        const sale = await manager.findOneByOrFail(Sale, { id: line.saleId });
        if (sale.operatorId === actor.id)
          throw new ForbiddenException(
            'Another staff member must issue or return your materials',
          );
        // Lock the warehouse row before looking up the shared operator balance.
        // This also serializes first issues when no operator stock row exists yet.
        const item = await manager.findOneOrFail(Item, {
          where: { id: line.itemId },
          lock,
        });
        if (issue) Object.assign(line, await convertStock(manager, line));
        if (!Number.isFinite(line.unit) || line.unit <= 0)
          throw new ConflictException('Invalid stock quantity');
        const delta = issue ? line.unit : -line.unit;
        if (item.quantity < delta)
          throw new ConflictException('Insufficient warehouse stock');
        const stock = await manager.findOne(OperatorStock, {
          where: { itemId: item.id, status: 'Active' },
          lock,
        });
        const balance = roundUnits((stock?.quantity ?? 0) + delta);
        if (balance < 0)
          throw new ConflictException(
            'Insufficient unused stock to reverse this issue',
          );
        if (stock)
          await manager.update(OperatorStock, stock.id, { quantity: balance });
        else
          await manager.save(OperatorStock, {
            itemId: item.id,
            uomId: line.uomId,
            quantity: balance,
            description: 'Stocked-out for Sale Item ' + id,
            status: 'Active',
            baseUomId: line.baseUomId,
            unit: line.unit,
          });
        await manager.update(Item, item.id, {
          quantity: roundUnits(item.quantity - delta),
        });
      }
      const now = new Date();
      await manager.insert(SalesItemNote, {
        saleItemId: id,
        userId: actor.id,
        date: now,
        hour: now,
        text: line.status + ' -> ' + status + ' / ' + line.unit + ' base units',
      });
      line.status = status;
      return manager.save(line);
    });
  }

  async remove(id: string) {
    return this.saleItemRepository.manager.transaction(async (manager) => {
      const line = await manager.findOne(SaleItems, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!line) throw new NotFoundException('Request line not found');
      if (line.status !== 'Requested')
        throw new ConflictException(
          'Processed stock requests cannot be deleted',
        );
      return manager.remove(line);
    });
  }
}
