import { ConflictException, Injectable } from '@nestjs/common';
import { CreateFixedCostDto } from './dto/create-fixed-cost.dto';
import { UpdateFixedCostDto } from './dto/update-fixed-cost.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, Repository } from 'typeorm';
import { FixedCost } from 'src/entities/fixed-cost.entity';

@Injectable()
export class FixedCostService {
  constructor(
    @InjectRepository(FixedCost)
    private fixedCostRepository: Repository<FixedCost>,
  ) {}

  async create(createFixedCostDto: CreateFixedCostDto) {
    try {
      return await this.fixedCostRepository.save({
        amount: createFixedCostDto.amount,
        expenseDate: createFixedCostDto.expenseDate,
        description: createFixedCostDto.description.trim(),
        note: createFixedCostDto.note?.trim() || null,
      });
    } catch (error) {
      throw new ConflictException(
        error?.message || 'Unable to create expense',
      );
    }
  }

  async findAll(skip: number, take: number, search?: string) {
    const term = search?.trim() ? ILike('%' + search.trim() + '%') : undefined;
    const [fixedCosts, total] = await this.fixedCostRepository.findAndCount({
      where: term ? [{ description: term }, { note: term }] : undefined,
      skip: Number(skip),
      take: Number(take),
      order: {
        expenseDate: 'DESC',
        createdAt: 'DESC',
        id: 'DESC',
      },
    });

    return { fixedCosts, total };
  }

  findOne(id: string) {
    return this.fixedCostRepository.findOne({ where: { id } });
  }

  update(id: string, updateFixedCostDto: UpdateFixedCostDto) {
    const payload: Partial<FixedCost> = {};

    if (updateFixedCostDto.amount !== undefined) {
      payload.amount = updateFixedCostDto.amount;
    }
    if (updateFixedCostDto.expenseDate !== undefined) {
      payload.expenseDate = updateFixedCostDto.expenseDate;
    }
    if (updateFixedCostDto.description !== undefined) {
      payload.description = updateFixedCostDto.description.trim();
    }
    if (updateFixedCostDto.note !== undefined) {
      payload.note = updateFixedCostDto.note?.trim() || null;
    }

    return this.fixedCostRepository.update(id, payload);
  }

  remove(id: string) {
    return this.fixedCostRepository.delete(id);
  }
}
