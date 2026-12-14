import { SaleItems } from '../entities/sale-item.entity';
import { requestFields } from '../sale-items/request-fields';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateSaleDto } from './dto/create-sale.dto';
import { UpdateSaleDto } from './dto/update-sale.dto';
import { Sale } from 'src/entities/sale.entity';
import { Item } from 'src/entities/item.entity';

@Injectable()
export class SalesService {
  constructor(
    @InjectRepository(Sale)
    private readonly saleRepository: Repository<Sale>,
  ) {}

  async create(dto: CreateSaleDto) {
    if (!Array.isArray(dto.saleItems) || !dto.saleItems.length)
      throw new ConflictException('At least one request line is required');
    return this.saleRepository.manager.transaction(async (manager) => {
      const sale = await manager.save(Sale, {
        series: dto.series,
        operatorId: dto.operatorId,
        status: 'Requested',
        orderDate: new Date(dto.orderDate),
        totalQuantity: Number(dto.totalQuantity),
        note: dto.note,
      });
      const lines = await Promise.all(dto.saleItems.map((line) => requestFields(manager,line, sale.id)));
      for (const line of lines) {
        const item = await manager.findOneBy(Item, { id: line.itemId });
        if (!item) throw new NotFoundException('Requested item not found');
        if (item.quantity < line.unit)
          throw new ConflictException(
            'Requested quantity exceeds available stock',
          );
      }
      await manager.insert(SaleItems, lines);
      return manager.findOne(Sale, {
        where: { id: sale.id },
        relations: ['saleItems', 'operator'],
      });
    });
  }

  async findAll(
    skip: number,
    take: number,
    filters?: {
      search?: string;
      startDate?: string;
      endDate?: string;
      status?: string;
    },
  ) {
    const queryBuilder = this.saleRepository
      .createQueryBuilder('sale')
      .leftJoinAndSelect('sale.saleItems', 'saleItems')
      .leftJoinAndSelect('sale.operator', 'operator')
      .orderBy('sale.createdAt', 'DESC')
      .addOrderBy('sale.id', 'DESC')
      .skip(Number(skip))
      .take(Number(take));

    if (filters?.search?.trim()) {
      const search = `%${filters.search.trim().toLowerCase()}%`;
      queryBuilder.andWhere(
        `(LOWER(sale.series) LIKE :search
          OR LOWER(COALESCE(sale.note, '')) LIKE :search
          OR LOWER(COALESCE(sale.status, '')) LIKE :search
          OR LOWER(COALESCE(operator.first_name, '')) LIKE :search
          OR LOWER(COALESCE(operator.last_name, '')) LIKE :search)`,
        { search },
      );
    }

    if (filters?.startDate) queryBuilder.andWhere('sale.orderDate >= :startDate', { startDate: filters?.startDate });
    if (filters?.endDate) queryBuilder.andWhere('sale.orderDate < DATE_ADD(DATE(:endDate), INTERVAL 1 DAY)', { endDate: filters?.endDate });

    if (
      filters?.status?.trim() &&
      filters.status.trim().toLowerCase() !== 'all'
    ) {
      queryBuilder.andWhere('sale.status = :status', {
        status: filters.status.trim(),
      });
    }

    const [sales, total] = await queryBuilder.getManyAndCount();

    return {
      sales,
      total,
    };
  }

  async findAllSales() {
    return this.saleRepository.find({
      relations: ['saleItems', 'operator'],
    });
  }

  findOne(id: string) {
    return this.saleRepository.findOne({
      where: { id },
      relations: ['saleItems', 'operator'],
    });
  }

  async update(id: string, dto: UpdateSaleDto) {
    return this.saleRepository.manager.transaction(async (manager) => {
      const lock = { mode: 'pessimistic_write' as const };
      const sale = await manager.findOne(Sale, { where: { id }, lock });
      if (!sale) throw new NotFoundException('Store request not found');
      const existing = await manager
        .createQueryBuilder(SaleItems, 'line')
        .where('line.saleId = :id', { id })
        .setLock('pessimistic_write')
        .getMany();
      if (!Array.isArray(dto.saleItems))
        throw new ConflictException('Supply the request lines');
      const pending = new Map(existing.map((line) => [line.id, line]));
      for (const line of dto.saleItems) {
        const fields = await requestFields(manager,line, id);
        if (line.id) {
          const saved = pending.get(line.id);
          if (!saved || saved.status !== 'Requested')
            throw new ConflictException(
              'Only pending lines on this request can be edited',
            );
          pending.delete(line.id);
        }
        const item = await manager.findOneByOrFail(Item, { id: line.itemId });
        if (item.quantity < fields.unit)
          throw new ConflictException(
            'Requested quantity exceeds available stock',
          );
        if (line.id) await manager.update(SaleItems, line.id, fields);
        else await manager.insert(SaleItems, fields);
      }
      for (const line of pending.values()) {
        if (line.status !== 'Requested')
          throw new ConflictException('Processed lines cannot be removed');
        await manager.remove(line);
      }
      sale.note = dto.note ?? sale.note;
      sale.totalQuantity = dto.totalQuantity ?? sale.totalQuantity;
      sale.series = dto.series ?? sale.series;
      if (dto.orderDate) sale.orderDate = new Date(dto.orderDate);
      await manager.save(sale);
      return manager.findOne(Sale, {
        where: { id },
        relations: ['saleItems', 'operator'],
      });
    });
  }

  async remove(id: string) {
    const sale = await this.saleRepository.findOne({
      where: { id },
      relations: ['saleItems'],
    });

    if (!sale) {
      throw new Error(`Sale with ID ${id} not found`);
    }

    if (sale.saleItems.length > 0) {
      throw new ConflictException('Sale has items and cannot be deleted');
    }

    const deletedSale = await this.saleRepository.remove(sale);

    return deletedSale;
  }
}
