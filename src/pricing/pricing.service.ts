import {EntityManager} from 'typeorm';
import {convertStock} from '../stock-conversion';
import {estimate, validateRules} from './production-cost';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, ILike, Repository } from 'typeorm';
import { CreatePricingDto } from './dto/create-pricing.dto';
import { UpdatePricingDto } from './dto/update-pricing.dto';
import { Pricing } from 'src/entities/pricing.entity';
import { ItemBom } from 'src/entities/item-bom.entity';
import { Item } from 'src/entities/item.entity';

export type StandardCostLineSource = 'bom_line_standard' | 'pricing' | 'purchase_price';

export type StandardCostPreviewLine = {
  name:string;
  componentItemId: string;
  quantityPerUnit: number;
  width?: number | null;
  height?: number | null;
  unitCostSource: StandardCostLineSource;
  unitCost: number;
  extendedCost: number;
};

@Injectable()
export class PricingService {
  constructor(
    @InjectRepository(Pricing)
    private readonly pricingRepository: Repository<Pricing>,
    @InjectRepository(ItemBom)
    private readonly itemBomRepository: Repository<ItemBom>,
    @InjectRepository(Item)
    private readonly itemRepository: Repository<Item>,
  ) {}

  async create(createPricingDto: CreatePricingDto) {
    const { itemId, serviceId, nonStockServiceId, isNonStockService } = createPricingDto;

    // Auto-correct the isNonStockService flag based on which ID is provided
    let correctedIsNonStockService = isNonStockService;
    if (nonStockServiceId && !serviceId) {
      correctedIsNonStockService = true;
    } else if (serviceId && !nonStockServiceId) {
      correctedIsNonStockService = false;
    }

    // Check for existing pricing based on service type
    let existing;
    if (correctedIsNonStockService && nonStockServiceId) {
      existing = await this.pricingRepository.findOne({
        where: { itemId, nonStockServiceId, isNonStockService: true }
      });
    } else if (serviceId) {
      existing = await this.pricingRepository.findOne({
        where: { itemId, serviceId, isNonStockService: false }
      });
    }

    if (existing) {
      throw new ConflictException('Pricing already exists for this item and service');
    }

    // Create pricing with corrected flag
    const pricingData = {
      ...createPricingDto,
      isNonStockService: correctedIsNonStockService
    };

    const pricing = this.pricingRepository.create(pricingData);
    return await this.pricingRepository.save(pricing);
  }

  async findAll(skip: number, take: number, search?: string) {
    const term = search?.trim() ? ILike('%' + search.trim() + '%') : undefined;
    const [pricings, total] = await this.pricingRepository.findAndCount({
      where: term ? [
        { item: { name: term } },
        { service: { name: term } },
        { nonStockService: { name: term } },
      ] : undefined,
      skip: +skip,
      take: +take,
      order: { createdAt: 'DESC', id: 'DESC' },
      relations: ['item', 'service', 'nonStockService']
    });
    
    return { pricings, total };
  }

  async findAllPricing() {
    return this.pricingRepository.find({
      relations: ['item', 'service', 'nonStockService']
    });
  }

  /**
   * Read-only single-level standard BOM cost roll-up for parent catalog item pricing UI.
   * @see docs/PRICING_STANDARD_COST_PREVIEW.md
   */
  async standardCostPreview(itemId: string, serviceId: string, nonStockService: boolean) {
    const methodology = 'single_level_standard_bom_rollup';
    const currency = 'ETB';

    const bom = await this.itemBomRepository
      .createQueryBuilder('bom')
      .leftJoinAndSelect('bom.lines', 'line')
      .leftJoinAndSelect('line.componentItem','component')
      .where('bom.itemId = :itemId', { itemId })
      .andWhere('bom.isActive = :active', { active: true })
      .orderBy('line.sortOrder', 'ASC')
      .getOne();

    if (!bom?.lines?.length) {
      return {
        methodology,
        suggestedCostPrice: null,
        currency,
        bomId: null,
        lines: [] as StandardCostPreviewLine[],
        warnings: ['No active BOM or no lines for this item'],
      };
    }

    const componentIds = [...new Set(bom.lines.map(l => l.componentItemId))];
    const nestedBoms =
      componentIds.length > 0
        ? await this.itemBomRepository.find({
            where: { itemId: In(componentIds), isActive: true },
            select: ['itemId'],
          })
        : [];
    const nestedItemIds = new Set(nestedBoms.map(b => b.itemId));

    const warnings: string[] = [];
    const lines: StandardCostPreviewLine[] = [];
    let sum = 0;

    for (const line of bom.lines) {
      if (nestedItemIds.has(line.componentItemId)) {
        warnings.push(
          `Component ${line.componentItemId} has its own active BOM; rollup is single-level only (nested explosion not applied).`,
        );
      }

      const quantityPerUnit = parseFloat(String(line.quantityPerUnit ?? 0));
      const w = line.width != null ? parseFloat(String(line.width)) : null;
      const h = line.height != null ? parseFloat(String(line.height)) : null;
      const hasArea = w != null && h != null && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0;

      const { unitCost, source } = await this.resolveBomLineUnitCost(
        line.componentItemId,
        line.standardUnitCost,
        serviceId,
        nonStockService,
      );

      const extendedCost = hasArea ? quantityPerUnit * w * h * unitCost : quantityPerUnit * unitCost;
      sum += extendedCost;

      if (source === 'purchase_price' && unitCost === 0) {
        warnings.push(
          `Component ${line.componentItemId}: used purchase_price fallback 0 (set BOM standard, component pricing for this service, or items.purchase_price).`,
        );
      }

      lines.push({
        name:line.componentItem?.name || line.componentItemId,
        componentItemId: line.componentItemId,
        quantityPerUnit,
        width: hasArea ? w : null,
        height: hasArea ? h : null,
        unitCostSource: source,
        unitCost: this.roundMoney(unitCost, 6),
        extendedCost: this.roundMoney(extendedCost, 6),
      });
    }

    return {
      methodology,
      suggestedCostPrice: this.roundMoney(sum, 2),
      currency,
      bomId: bom.id,
      lines,
      warnings: [...new Set(warnings)],
    };
  }

  async saveProductionCost(id:string,input:unknown,actor:string){
    const rules=validateRules(input);
    await this.pricingRepository.findOneByOrFail({id});
    await this.pricingRepository.query('INSERT INTO production_costs (pricingId,rules,updatedBy) VALUES (?,?,?) ON DUPLICATE KEY UPDATE rules=VALUES(rules),updatedBy=VALUES(updatedBy)',[id,JSON.stringify(rules),actor]);
    return {rules};
  }

  async orderCost(manager:EntityManager, item:{pricingId?:string;itemId:string;serviceId?:string;nonStockServiceId?:string;quantity:unknown;width?:unknown;height?:unknown;uomId:string}, fallback:number){
    if(!item.pricingId)return fallback;
    const service = new PricingService(manager.getRepository(Pricing),manager.getRepository(ItemBom),manager.getRepository(Item));
    const rules=await service.loadRules(item.pricingId);
    const preview=await service.productionCost(item.pricingId,{
      quantity:String(item.quantity),width:String(item.width||0),height:String(item.height||0),uomId:item.uomId,
      itemId:item.itemId,serviceId:item.nonStockServiceId||item.serviceId
    },rules);
    return preview.lines.length ? preview.total : fallback;
  }

  private async loadRules(id:string){
    const [record]=await this.pricingRepository.query('SELECT rules FROM production_costs WHERE pricingId=?',[id]);
    return validateRules(typeof record?.rules==='string'?JSON.parse(record.rules):record?.rules??[]);
  }

  async productionCost(id:string,q:Record<string,string>,configured?:ReturnType<typeof validateRules>){
    const price=await this.pricingRepository.findOneByOrFail({id});
    const rules=configured??await this.loadRules(id);
    if((q.itemId&&price.itemId!==q.itemId)||(q.serviceId&&q.serviceId!==(price.isNonStockService?price.nonStockServiceId:price.serviceId)))throw new ConflictException('Choose matching item and service pricing');
    const bom=await this.standardCostPreview(price.itemId,price.isNonStockService?price.nonStockServiceId:price.serviceId,price.isNonStockService);
    const materials=bom.lines.map(l=>({name:l.name,cost:l.extendedCost}));
    if (!materials.length && !rules.length) {
      const reference = Number(price.costPrice) || Number((await this.itemRepository.findOneBy({id:price.itemId}))?.purchase_price);
      if (reference > 0) {
        materials.push({name: Number(price.costPrice) ? 'Catalog cost' : 'Item purchase cost',cost:reference});
        bom.warnings = ['No BOM or production rates set. Using a reference cost.'];
      }
    }
    const width=Number(q.width||0),height=Number(q.height||0);
    const area=Number(price.width)*Number(price.height);
    const pieces=Number(q.quantity??1);
    const setup=q.quantity===undefined;
    const units=q.uomId?(await convertStock(this.pricingRepository.manager,{itemId:price.itemId,uomId:q.uomId,quantity:pieces},{width,height})).unit:Number(q.unit??1);
    const output=units/(width>0&&height>0&&area>0?area:1);
    const scale=width>0&&height>0?Math.sqrt(units/(pieces*width*height)):1;
    if(setup&&rules.some(r=>r.basis==='perimeter')&&!area)bom.warnings.push('Edge costs use a 1 x 1 example here. Line estimates use entered dimensions.');
    const preview=estimate(rules,materials,output,pieces,setup?Number(price.width)||1:width*scale,setup?Number(price.height)||1:height*scale);
    return {...preview,rules,warnings:bom.warnings};
  }

  private roundMoney(value: number, decimals: number): number {
    const f = 10 ** decimals;
    return Math.round((Number.isFinite(value) ? value : 0) * f) / f;
  }

  private async resolveBomLineUnitCost(
    componentItemId: string,
    standardUnitCost: number | null | undefined,
    serviceId: string,
    nonStockService: boolean,
  ): Promise<{ unitCost: number; source: StandardCostLineSource }> {
    if (standardUnitCost != null && !Number.isNaN(parseFloat(String(standardUnitCost)))) {
      return { unitCost: parseFloat(String(standardUnitCost)), source: 'bom_line_standard' };
    }

    const pricingRows = nonStockService
      ? await this.pricingRepository.find({
          where: { itemId: componentItemId, nonStockServiceId: serviceId, isNonStockService: true },
          select: ['costPrice'],
        })
      : await this.pricingRepository.find({
          where: { itemId: componentItemId, serviceId, isNonStockService: false },
          select: ['costPrice'],
        });

    const costs = pricingRows
      .map(r => parseFloat(String(r.costPrice)))
      .filter(n => Number.isFinite(n) && n >= 0);
    if (costs.length > 0) {
      return { unitCost: Math.min(...costs), source: 'pricing' };
    }

    const item = await this.itemRepository.findOne({
      where: { id: componentItemId },
      select: ['id', 'purchase_price'],
    });
    const pp = item?.purchase_price != null ? parseFloat(String(item.purchase_price)) : 0;
    const unitCost = !Number.isNaN(pp) && pp >= 0 ? pp : 0;
    return { unitCost, source: 'purchase_price' };
  }

  async findOne(id: string) {
    const pricing = await this.pricingRepository.findOne({
      where: { id },
      relations: ['item', 'service', 'nonStockService']
    });

    if (!pricing) {
      throw new NotFoundException('Pricing not found');
    }

    return pricing;
  }

  async update(id: string, updatePricingDto: UpdatePricingDto) {
    const existing = await this.pricingRepository.findOne({
      where: { id }
    });

    if (!existing) {
      throw new NotFoundException('Pricing not found');
    }

    // Auto-correct the isNonStockService flag based on which ID is provided
    const { serviceId, nonStockServiceId, isNonStockService } = updatePricingDto;
    let correctedIsNonStockService = isNonStockService;
    
    if (nonStockServiceId && !serviceId) {
      correctedIsNonStockService = true;
    } else if (serviceId && !nonStockServiceId) {
      correctedIsNonStockService = false;
    }

    // Update with corrected flag
    const updateData = {
      ...updatePricingDto,
      isNonStockService: correctedIsNonStockService
    };

    await this.pricingRepository.update(id, updateData);
    
    return await this.pricingRepository.findOne({
      where: { id },
      relations: ['item', 'service', 'nonStockService']
    });
  }

  async remove(id: string) {
    const existing = await this.pricingRepository.findOne({
      where: { id }
    });

    if (!existing) {
      throw new NotFoundException('Pricing not found');
    }

    await this.pricingRepository.remove(existing);
    return { message: `Pricing with ID ${id} removed successfully` };
  }
}
