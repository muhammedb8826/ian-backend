import { PricingService } from '../pricing/pricing.service';
import { resizeApprovedCosts, quoteMarkup, effectiveLineCost, resolveCosts, checkMargin, netShare } from '../pricing/line-margin';
import { requireSellableLines } from '../items/eligibility';
import {convertStock} from '../stock-conversion';
import {ForbiddenException} from '@nestjs/common';
import { proformaPeriod } from './proforma-period';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ProformaInvoice } from 'src/entities/proforma-invoice.entity';
import { ProformaInvoiceItem } from 'src/entities/proforma-invoice-item.entity';
import { Pricing } from 'src/entities/pricing.entity';
import { Customer } from 'src/entities/customer.entity';
import { CreateProformaInvoiceDto } from './dto/create-proforma-invoice.dto';
import { UpdateProformaInvoiceDto } from './dto/update-proforma-invoice.dto';
import { CreateProformaInvoiceItemDto } from './dto/create-proforma-invoice-item.dto';
import { OrdersService } from 'src/orders/orders.service';
import { CreateOrderDto } from 'src/orders/dto/create-order.dto';
import {
  defaultCreditTermForCustomerType,
  normalizeCreditTerm,
} from 'src/common/credit-term.util';

/**
 * Supervisor gate: create → PendingApproval → Approved → (Sent) → Accepted → Converted
 * Rejected can reopen to Draft / PendingApproval for revision.
 */
const EDITABLE_STATUSES = new Set([
  'Draft',
  'PendingApproval',
  'Approved',
  'Sent',
  'Rejected',
]);
const APPROVABLE_STATUSES = new Set(['PendingApproval']);
const SENDABLE_STATUSES = new Set(['Approved']);
/** Accept only after Mark Sent — sequential workflow. */
const ACCEPTABLE_STATUSES = new Set(['Sent']);
const REJECTABLE_STATUSES = new Set(['PendingApproval', 'Approved', 'Sent']);
const CONVERTIBLE_STATUSES = new Set(['Accepted']);
const TERMINAL_STATUSES = new Set(['Converted']);
const PRICE_EPSILON = 0.0001;

@Injectable()
export class ProformaInvoicesService {
  constructor(
    private readonly pricingCosts: PricingService,
    @InjectRepository(ProformaInvoice)
    private readonly proformaRepository: Repository<ProformaInvoice>,
    @InjectRepository(ProformaInvoiceItem)
    private readonly proformaItemRepository: Repository<ProformaInvoiceItem>,
    @InjectRepository(Pricing)
    private readonly pricingRepository: Repository<Pricing>,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    private readonly ordersService: OrdersService,
    private readonly dataSource: DataSource,
  ) {}

  private relations() {
    return [
      'customer',
      'salesPartner',
      'items',
      'items.item',
      'items.service',
      'items.nonStockService',
      'items.pricing',
      'items.uom',
      'convertedOrder',
    ];
  }

  private assertEditable(proforma: ProformaInvoice) {
    if (TERMINAL_STATUSES.has(proforma.status)) {
      throw new BadRequestException(
        `Proforma in status "${proforma.status}" cannot be edited`,
      );
    }
    if (!EDITABLE_STATUSES.has(proforma.status)) {
      throw new BadRequestException(
        `Proforma in status "${proforma.status}" cannot be edited. Reopen it to Draft first.`,
      );
    }
  }

  /**
   * Prices stay editable until Accepted (pricesLocked).
   * Supervisor approval does not freeze commercial terms.
   */
  private assertPricesEditable(proforma: ProformaInvoice) {
    this.assertEditable(proforma);
    if (proforma.status === 'Accepted' || proforma.pricesLocked) {
      throw new BadRequestException(
        'Prices are locked on this proforma and cannot be changed',
      );
    }
  }

  /**
   * Resolve line commercial amount for conversion.
   * Prefer totalAmount; if missing, use unitPrice (legacy rows store line total
   * there) or unitPrice × quantity when both look like a true unit × qty.
   */
  private resolveLineAmount(item: {
    totalAmount?: number | string | null;
    unitPrice?: number | string | null;
    quantity?: number | string | null;
    unit?: number | string | null;
    width?: number | string | null;
    height?: number | string | null;
    pricing?: { sellingPrice?: number | string | null } | null;
  }): number {
    const total = parseFloat((item.totalAmount ?? 0).toString());
    if (Number.isFinite(total) && total > 0) return total;

    const unitPrice = parseFloat((item.unitPrice ?? 0).toString());
    const qty = parseFloat((item.quantity ?? 0).toString());
    if (Number.isFinite(unitPrice) && unitPrice > 0) {
      if (Number.isFinite(qty) && qty > 1) {
        // Ambiguous legacy: if totalAmount was never stored, treat unitPrice as
        // true unit price when qty > 1.
        return parseFloat((unitPrice * qty).toFixed(4));
      }
      return unitPrice;
    }

    // Recover from catalog when UI saved 0 (locked Accepted with empty prices)
    const rate = parseFloat((item.pricing?.sellingPrice ?? 0).toString());
    if (Number.isFinite(rate) && rate > 0) {
      const areaUnit = parseFloat((item.unit ?? 0).toString());
      if (Number.isFinite(areaUnit) && areaUnit > 0) {
        return parseFloat((areaUnit * rate).toFixed(4));
      }
      const w = parseFloat((item.width ?? 0).toString());
      const h = parseFloat((item.height ?? 0).toString());
      if (w > 0 && h > 0 && qty > 0) {
        return parseFloat((w * h * qty * rate).toFixed(4));
      }
      if (qty > 0) {
        return parseFloat((qty * rate).toFixed(4));
      }
      return rate;
    }

    return 0;
  }

  private isOverridden(quoted: number, list: number) {
    return Math.abs(quoted - list) > PRICE_EPSILON;
  }

  private async resolveLinePricing(item:CreateProformaInvoiceItemDto,role:string,share:number,previous?:ProformaInvoiceItem){
    const price=await this.pricingRepository.findOne({where:{id:item.pricingId}});
    if(!price || price.itemId!==item.itemId || (item.isNonStockService ? !item.nonStockServiceId || price.nonStockServiceId!==item.nonStockServiceId : !item.serviceId || price.serviceId!==item.serviceId))
      throw new BadRequestException('Choose catalog pricing for this material and service');
    const {unit}=await convertStock(this.dataSource.manager,item,item);
    const area=Number(price.width)*Number(price.height);
    const divider=Number(item.width)>0 && Number(item.height)>0 && area>0 ? area:1;
    const listUnitPrice=Number((unit*Number(price.sellingPrice)/divider).toFixed(2));
    const quotedUnitPrice=Number(item.unitPrice);
    const total=Number(item.totalAmount);
    if(![listUnitPrice,quotedUnitPrice,total].every(n=>Number.isFinite(n)&&n>0))
      throw new BadRequestException('Enter a valid positive quote price');
    if(!['ADMIN','SUPERVISOR'].includes(role) && Math.min(quotedUnitPrice,total)<listUnitPrice-0.00001)
      throw new ForbiddenException('Only a supervisor or admin may quote below ETB '+listUnitPrice.toFixed(2));
    const approved = role==='SUPERVISOR' && previous?.costOverride!=null && item.quoteMarkup!=null
      ? resizeApprovedCosts(previous,(await convertStock(this.dataSource.manager,previous,previous)).unit,unit)
      : previous;
    const {costOverride,costBreakdown,mergeStandardCost} = resolveCosts(item,role,approved);
    const cost = await effectiveLineCost(costOverride,mergeStandardCost,()=> this.pricingCosts.orderCost(this.dataSource.manager,item,
      unit * Number(price.costPrice || 0) / divider));
    const marginException = checkMargin(role,total,cost,share);
    return {marginException,mergeStandardCost,costBreakdown,costOverride,quotedUnitPrice,listUnitPrice,isPriceOverridden:this.isOverridden(quotedUnitPrice,listUnitPrice)};
  }

  private checkTotals(items:{totalAmount?:unknown}[],subtotal:unknown,tax:unknown,grand:unknown,role:string){
    if(['ADMIN','SUPERVISOR'].includes(role))return;
    const sum=items.reduce((n,row)=>n+Number(row.totalAmount),0);
    if(![sum,Number(subtotal),Number(grand),Number(tax??0)].every(Number.isFinite)||Number(tax??0)<0||Number(subtotal)+0.005<sum||Number(grand)+0.005<sum+Number(tax??0))
      throw new BadRequestException('Quote totals cannot discount the line amounts');
  }

  private async mapItems(
    proformaId: string,
    items: CreateProformaInvoiceItemDto[],role:string,share:number,previous:ProformaInvoiceItem[]=[],
  ) {
    const originals = new Map(previous.map(line=>[line.id,line]));
    return Promise.all(
      items.map(async (item) => {
        const old = originals.get(item.id);
        originals.delete(item.id);
        const { marginException, mergeStandardCost, costBreakdown, costOverride, quotedUnitPrice, listUnitPrice, isPriceOverridden } =
          await this.resolveLinePricing(item,role,share,old?.pricingId===item.pricingId ? old : undefined);

        return this.proformaItemRepository.create({
          quoteMarkup: quoteMarkup(item.quoteMarkup), marginException, mergeStandardCost, costBreakdown, costOverride,
          proformaInvoiceId: proformaId,
          itemId: item.itemId,
          serviceId: item.isNonStockService ? null : item.serviceId || null,
          nonStockServiceId: item.isNonStockService
            ? item.nonStockServiceId || null
            : null,
          isNonStockService: item.isNonStockService || false,
          width: item.width != null ? parseFloat(item.width.toString()) : null,
          height:
            item.height != null ? parseFloat(item.height.toString()) : null,
          discount: parseFloat((item.discount || 0).toString()),
          level: parseFloat((item.level || 0).toString()),
          totalAmount: parseFloat((item.totalAmount || 0).toString()),
          uomId: item.uomId,
          quantity: parseFloat((item.quantity || 0).toString()),
          unitPrice: quotedUnitPrice,
          listUnitPrice,
          isPriceOverridden,
          description: item.description || '',
          isDiscounted: item.isDiscounted || false,
          pricingId: item.pricingId,
          baseUomId: item.baseUomId,
          unit: parseFloat((item.unit || 0).toString()),
          componentsJson: item.components?.length
            ? JSON.stringify(item.components)
            : null,
        });
      }),
    );
  }

  private validateItems(items: CreateProformaInvoiceDto['items']) {
    if (!items || items.length === 0) {
      throw new BadRequestException('At least one proforma item is required');
    }

    for (const item of items) {
      if (!item.itemId) {
        throw new BadRequestException('Item ID is required for all proforma items');
      }
      if (!item.serviceId && !item.nonStockServiceId) {
        throw new BadRequestException(
          'Either Service ID or Non-Stock Service ID is required for all proforma items',
        );
      }
      if (item.nonStockServiceId && !item.isNonStockService) {
        throw new BadRequestException(
          'isNonStockService must be true when nonStockServiceId is provided',
        );
      }
      if (item.serviceId && item.isNonStockService) {
        throw new BadRequestException(
          'isNonStockService must be false when serviceId is provided',
        );
      }
      if (!item.pricingId) {
        throw new BadRequestException('Pricing ID is required for all proforma items');
      }
      if (!item.uomId) {
        throw new BadRequestException('UOM ID is required for all proforma items');
      }
      if (!item.baseUomId) {
        throw new BadRequestException('Base UOM ID is required for all proforma items');
      }
      if (item.unitPrice == null || Number.isNaN(Number(item.unitPrice))) {
        throw new BadRequestException('Unit price is required for all proforma items');
      }
    }
  }

  async create(dto: CreateProformaInvoiceDto,role='') {
    if (!dto.customerId) {
      throw new BadRequestException('Customer ID is required');
    }
    this.validateItems(dto.items);
    await requireSellableLines(this.dataSource.manager, dto.items);
    this.checkTotals(dto.items,dto.totalAmount,dto.tax,dto.grandTotal,role);
    const period = proformaPeriod(dto.issueDate, dto.validUntil);

    const customer = await this.customerRepository.findOne({
      where: { id: dto.customerId },
    });
    if (!customer) {
      throw new BadRequestException('Customer not found');
    }

    const creditTerm = dto.creditTerm
      ? normalizeCreditTerm(dto.creditTerm)
      : defaultCreditTermForCustomerType(customer.customerType);

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const year = new Intl.DateTimeFormat('en', {year:'numeric',timeZone:'Africa/Nairobi'}).format(new Date());
      const key='PI-'+year;
      // The counter row stays locked through invoice creation and rolls back with it.
      await queryRunner.query('INSERT INTO document_sequences (prefix,counter) VALUES (?,0) ON DUPLICATE KEY UPDATE counter=counter',[key]);
      const [row]=await queryRunner.query('SELECT counter FROM document_sequences WHERE prefix=? FOR UPDATE',[key]);
      let next=Number(row.counter);
      if(!next){
        const [last]=await queryRunner.query("SELECT MAX(CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(series,'-',2),'-',-1) AS UNSIGNED)) AS n FROM proforma_invoices WHERE series REGEXP ?",['^PI-[0-9]{4,5}-'+year+'$']);
        next=Number(last.n||0);
      }
      let series:string;
      do {
        series='PI-'+String(++next).padStart(4,'0')+'-'+year;
      } while((await queryRunner.query('SELECT id FROM proforma_invoices WHERE series=? UNION ALL SELECT id FROM orders WHERE series=? LIMIT 1',[series,series])).length);
      await queryRunner.query('UPDATE document_sequences SET counter=? WHERE prefix=?',[next,key]);
      const proforma = this.proformaRepository.create({
        series,
        customerId: dto.customerId,
        // Supervisor gate: always start PendingApproval (ignore client Draft)
        status: 'PendingApproval',
        ...period,
        orderSource: dto.orderSource || 'Proforma',
        totalAmount: parseFloat((dto.totalAmount || 0).toString()),
        tax: parseFloat((dto.tax || 0).toString()),
        grandTotal: parseFloat((dto.grandTotal || 0).toString()),
        totalQuantity: parseFloat((dto.totalQuantity || 0).toString()),
        internalNote: dto.internalNote || '',
        salesPartnersId: dto.salesPartnersId || dto.salesPartner?.id || null,
        pricesLocked: false,
        pricesLockedAt: null,
        creditTerm,
      });

      const saved = await queryRunner.manager.save(ProformaInvoice, proforma);
      const items = await this.mapItems(saved.id, dto.items,role,netShare(dto.items,dto.grandTotal,dto.tax));
      await queryRunner.manager.save(ProformaInvoiceItem, items);
      await queryRunner.commitTransaction();

      return this.findOne(saved.id);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async findAll(
    skip = 0,
    take = 10,
    search?: string,
    status?: string,
  ) {
    const qb = this.proformaRepository
      .createQueryBuilder('proforma')
      .leftJoinAndSelect('proforma.customer', 'customer')
      .leftJoinAndSelect('proforma.items', 'items')
      .leftJoinAndSelect('items.item', 'item')
      .leftJoinAndSelect('proforma.convertedOrder', 'convertedOrder')
      .orderBy('proforma.createdAt', 'DESC')
      .skip(Number(skip))
      .take(Number(take));

    if (search) {
      qb.andWhere(
        '(proforma.series LIKE :search OR proforma.id LIKE :search OR customer.fullName LIKE :search OR customer.phone LIKE :search)',
        { search: `%${search}%` },
      );
    }

    if (status) {
      qb.andWhere('proforma.status = :status', { status });
    }

    const [proformas, total] = await qb.getManyAndCount();
    return { proformas, total };
  }

  async findOne(id: string) {
    const proforma = await this.proformaRepository.findOne({
      where: { id },
      relations: this.relations(),
    });
    if (!proforma) {
      throw new NotFoundException(`Proforma invoice ${id} not found`);
    }
    return proforma;
  }

  async update(id: string, dto: UpdateProformaInvoiceDto,role='') {
    const existing = await this.findOne(id);
    this.assertEditable(existing);
    await requireSellableLines(this.dataSource.manager, dto.items ?? existing.items);
    if(!dto.items && role !== 'ADMIN' && (Number(dto.grandTotal??existing.grandTotal)-Number(dto.tax??existing.tax) < Number(existing.grandTotal)-Number(existing.tax)))
      throw new BadRequestException('Include the quote lines to recheck margins.');
    this.checkTotals(dto.items??existing.items,dto.totalAmount??existing.totalAmount,dto.tax??existing.tax,dto.grandTotal??existing.grandTotal,role);

    if (dto.items) {
      this.assertPricesEditable(existing);
      this.validateItems(dto.items);
    }

    const period = proformaPeriod(
      dto.issueDate ?? existing.issueDate,
      dto.validUntil ?? existing.validUntil,
      existing.issueDate,
    );

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Keep the issued number immutable.
      existing.customerId = dto.customerId ?? existing.customerId;
      Object.assign(existing, period);
      existing.orderSource = dto.orderSource ?? existing.orderSource;
      existing.totalAmount =
        dto.totalAmount != null
          ? parseFloat(dto.totalAmount.toString())
          : existing.totalAmount;
      existing.tax =
        dto.tax != null ? parseFloat(dto.tax.toString()) : existing.tax;
      existing.grandTotal =
        dto.grandTotal != null
          ? parseFloat(dto.grandTotal.toString())
          : existing.grandTotal;
      existing.totalQuantity =
        dto.totalQuantity != null
          ? parseFloat(dto.totalQuantity.toString())
          : existing.totalQuantity;
      existing.internalNote = dto.internalNote ?? existing.internalNote;
      existing.salesPartnersId =
        dto.salesPartnersId ||
        dto.salesPartner?.id ||
        existing.salesPartnersId;
      if (dto.creditTerm) {
        existing.creditTerm = normalizeCreditTerm(dto.creditTerm);
      }

      existing.status=dto.status==='Draft'?'Draft':'PendingApproval';
      existing.approvedBy=null;
      await queryRunner.manager.save(ProformaInvoice, existing);

      if (dto.items) {
        await queryRunner.manager.delete(ProformaInvoiceItem, {
          proformaInvoiceId: id,
        });
        const items = await this.mapItems(id, dto.items,role,netShare(dto.items,dto.grandTotal??existing.grandTotal,dto.tax??existing.tax),existing.items);
        await queryRunner.manager.save(ProformaInvoiceItem, items);
      }

      await queryRunner.commitTransaction();
      return this.findOne(id);
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async remove(id: string) {
    const existing = await this.findOne(id);
    if (existing.status === 'Converted') {
      throw new BadRequestException('Converted proformas cannot be deleted');
    }
    await this.proformaRepository.remove(existing);
    return { id, deleted: true };
  }

  /**
   * Supervisor approval (guide step 3) — required before Accept / Convert.
   */
  async approve(id: string,actor:string) {
    const existing = await this.findOne(id);
    if (!APPROVABLE_STATUSES.has(existing.status)) {
      throw new BadRequestException(
        `Only PendingApproval proformas can be supervisor-approved (current: ${existing.status})`,
      );
    }
    if (!existing.items?.length) {
      throw new BadRequestException('Cannot approve a proforma with no items');
    }
    await requireSellableLines(this.dataSource.manager, existing.items);
    existing.approvedBy=actor;existing.status = 'Approved';
    existing.pricesLocked = false;
    existing.pricesLockedAt = null;
    await this.proformaRepository.save(existing);
    return this.findOne(id);
  }

  async markSent(id: string) {
    const existing = await this.findOne(id);
    if (!SENDABLE_STATUSES.has(existing.status)) {
      throw new BadRequestException(
        'Only supervisor-Approved proformas can be marked as Sent',
      );
    }
    existing.status = 'Sent';
    existing.pricesLocked = false;
    existing.pricesLockedAt = null;
    await this.proformaRepository.save(existing);
    return this.findOne(id);
  }

  /**
   * Customer acceptance freezes commercial terms (ERP standard).
   * Requires prior supervisor approval (Approved or Sent).
   */
  async accept(id: string) {
    const existing = await this.findOne(id);
    if (!ACCEPTABLE_STATUSES.has(existing.status)) {
      throw new BadRequestException(
        `Proforma in status "${existing.status}" cannot be accepted. Mark it as Sent after supervisor approval first.`,
      );
    }
    if (!existing.items?.length) {
      throw new BadRequestException('Cannot accept a proforma with no items');
    }

    const lineAmounts = existing.items.map((item) =>
      this.resolveLineAmount(item),
    );
    const computedTotal = lineAmounts.reduce((sum, amount) => sum + amount, 0);
    if (computedTotal <= 0) {
      throw new BadRequestException(
        'Cannot accept a proforma with zero line totals. Set prices before accepting.',
      );
    }

    // Sync header + line snapshots before locking so convert never sees zeros
    for (let i = 0; i < existing.items.length; i++) {
      const amount = lineAmounts[i];
      if (!(parseFloat((existing.items[i].totalAmount || 0).toString()) > 0)) {
        existing.items[i].totalAmount = amount;
      }
      if (!(parseFloat((existing.items[i].unitPrice || 0).toString()) > 0)) {
        existing.items[i].unitPrice = amount;
      }
      if (!(parseFloat((existing.items[i].listUnitPrice || 0).toString()) > 0)) {
        const catalog = parseFloat(
          (existing.items[i].pricing?.sellingPrice || 0).toString(),
        );
        existing.items[i].listUnitPrice = catalog > 0 ? catalog : amount;
      }
      await this.proformaItemRepository.save(existing.items[i]);
    }

    const headerTotal =
      parseFloat((existing.totalAmount || 0).toString()) > 0
        ? parseFloat(existing.totalAmount.toString())
        : computedTotal;
    const headerTax =
      parseFloat((existing.tax || 0).toString()) > 0
        ? parseFloat(existing.tax.toString())
        : parseFloat((headerTotal * 0.15).toFixed(2));
    const headerGrand =
      parseFloat((existing.grandTotal || 0).toString()) > 0
        ? parseFloat(existing.grandTotal.toString())
        : parseFloat((headerTotal + headerTax).toFixed(2));

    const now = new Date();
    existing.status = 'Accepted';
    existing.acceptedAt = now;
    existing.pricesLocked = true;
    existing.pricesLockedAt = now;
    existing.totalAmount = headerTotal;
    existing.tax = headerTax;
    existing.grandTotal = headerGrand;
    await this.proformaRepository.save(existing);
    return this.findOne(id);
  }

  async reject(id: string) {
    const existing = await this.findOne(id);
    if (!REJECTABLE_STATUSES.has(existing.status)) {
      throw new BadRequestException(
        `Proforma in status "${existing.status}" cannot be rejected`,
      );
    }
    existing.status = 'Rejected';
    // Keep commercial terms unlocked so the quote can be revised
    existing.pricesLocked = false;
    existing.pricesLockedAt = null;
    existing.acceptedAt = null;
    await this.proformaRepository.save(existing);
    return this.findOne(id);
  }

  /**
   * Reopen a rejected proforma for revision → PendingApproval (default) or Draft/Sent.
   */
  async reopen(
    id: string,
    targetStatus: 'Draft' | 'PendingApproval' | 'Sent' = 'PendingApproval',
  ) {
    const existing = await this.findOne(id);
    if (existing.status !== 'Rejected') {
      throw new BadRequestException(
        'Only rejected proformas can be reopened for revision',
      );
    }
    if (
      targetStatus !== 'Draft' &&
      targetStatus !== 'PendingApproval' &&
      targetStatus !== 'Sent'
    ) {
      throw new BadRequestException(
        'Reopen target must be Draft, PendingApproval, or Sent',
      );
    }
    // Sent without supervisor approve is not allowed — bump to PendingApproval
    if (targetStatus === 'Sent') {
      throw new BadRequestException(
        'Reopen as PendingApproval, then supervisor-approve before marking Sent',
      );
    }
    existing.status = targetStatus;
    existing.pricesLocked = false;
    existing.pricesLockedAt = null;
    existing.acceptedAt = null;
    await this.proformaRepository.save(existing);
    return this.findOne(id);
  }

  async convertToOrder(id: string,user:import('../orders/handoff').Staff) {
    const proforma = await this.findOne(id);

    if (proforma.convertedOrderId) {
      throw new BadRequestException('Proforma has already been converted to an order');
    }
    if (!CONVERTIBLE_STATUSES.has(proforma.status)) {
      throw new BadRequestException(
        `Only accepted proformas can be converted (current: ${proforma.status})`,
      );
    }
    if (!proforma.pricesLocked) {
      throw new BadRequestException(
        'Proforma prices must be locked (accepted) before conversion',
      );
    }
    if (!proforma.items?.length) {
      throw new BadRequestException('Proforma has no items to convert');
    }

    const lineAmounts = proforma.items.map((item) => this.resolveLineAmount(item));
    const computedTotal = lineAmounts.reduce((sum, amount) => sum + amount, 0);
    if (computedTotal <= 0) {
      throw new BadRequestException(
        'Cannot convert a proforma with zero line totals. Reject/reopen to set prices, or ensure catalog pricing exists for the lines.',
      );
    }

    // Persist recovered line amounts when locked rows were saved as 0
    for (let i = 0; i < proforma.items.length; i++) {
      const amount = lineAmounts[i];
      const item = proforma.items[i];
      let dirty = false;
      if (!(parseFloat((item.totalAmount || 0).toString()) > 0) && amount > 0) {
        item.totalAmount = amount;
        dirty = true;
      }
      if (!(parseFloat((item.unitPrice || 0).toString()) > 0) && amount > 0) {
        item.unitPrice = amount;
        dirty = true;
      }
      if (
        !(parseFloat((item.listUnitPrice || 0).toString()) > 0) &&
        item.pricing?.sellingPrice
      ) {
        item.listUnitPrice = parseFloat(item.pricing.sellingPrice.toString());
        dirty = true;
      }
      if (dirty) {
        await this.proformaItemRepository.save(item);
      }
    }

    const headerTotal =
      parseFloat((proforma.totalAmount || 0).toString()) > 0
        ? parseFloat(proforma.totalAmount.toString())
        : computedTotal;
    const headerTax =
      parseFloat((proforma.tax || 0).toString()) > 0
        ? parseFloat(proforma.tax.toString())
        : parseFloat((headerTotal * 0.15).toFixed(2));
    const headerGrand =
      parseFloat((proforma.grandTotal || 0).toString()) > 0
        ? parseFloat(proforma.grandTotal.toString())
        : parseFloat((headerTotal + headerTax).toFixed(2));
    const headerQty =
      parseFloat((proforma.totalQuantity || 0).toString()) > 0
        ? parseFloat(proforma.totalQuantity.toString())
        : proforma.items.reduce(
            (sum, item) => sum + (parseFloat((item.quantity || 0).toString()) || 0),
            0,
          );

    // Persist corrected header on the proforma when it was missing/zero
    if (
      !(parseFloat((proforma.totalAmount || 0).toString()) > 0) ||
      !(parseFloat((proforma.grandTotal || 0).toString()) > 0)
    ) {
      proforma.totalAmount = headerTotal;
      proforma.tax = headerTax;
      proforma.grandTotal = headerGrand;
      proforma.totalQuantity = headerQty;
      await this.proformaRepository.save(proforma);
    }

    const createOrderDto: CreateOrderDto = {
      series: proforma.series,
      customerId: proforma.customerId,
      status: 'Pending',
      orderDate: new Date(),
      orderSource: proforma.orderSource || 'Proforma',
      deliveryDate: new Date(),
      totalAmount: headerTotal,
      tax: headerTax,
      grandTotal: headerGrand,
      totalQuantity: headerQty,
      internalNote: proforma.internalNote,
      fileNames: proforma.fileNames || [],
      // Supervisor already approved on the proforma before Accept/Convert
      adminApproval: true,
      customer: undefined,
      salesPartner: proforma.salesPartnersId
        ? ({ id: proforma.salesPartnersId } as any)
        : undefined,
      orderItems: proforma.items.map((item, index) => {
        let components;
        try {
          components = item.componentsJson
            ? JSON.parse(item.componentsJson)
            : undefined;
        } catch {
          components = undefined;
        }

        const lineAmount = lineAmounts[index];
        const preservedUnit = parseFloat((item.unitPrice || 0).toString());

        return {
          id: undefined,
          orderId: undefined,
          itemId: item.itemId,
          serviceId: item.serviceId,
          nonStockServiceId: item.nonStockServiceId,
          isNonStockService: item.isNonStockService,
          width: item.width,
          height: item.height,
          discount: item.discount,
          level: item.level,
          totalAmount: lineAmount,
          adminApproval: true,
          uomId: item.uomId,
          quantity: item.quantity,
          // Preserve quoted unit price; revenue uses sales/totalAmount
          unitPrice: preservedUnit > 0 ? preservedUnit : lineAmount,
          sales: lineAmount,
          quoteMarkup: item.quoteMarkup, mergeStandardCost: item.mergeStandardCost, costBreakdown: item.costBreakdown, costOverride: item.costOverride,
          description: item.description,
          isDiscounted: item.isDiscounted,
          status: 'Received',
          pricingId: item.pricingId,
          baseUomId: item.baseUomId,
          unit: item.unit,
          orderItemNotes: [],
          components,
        };
      }),
      paymentTerm: {
        totalAmount: 0,
        remainingAmount: headerGrand,
        creditTerm:
          proforma.creditTerm ||
          defaultCreditTermForCustomerType(proforma.customer?.customerType),
        transactions: [],
      } as any,
    };

    const order = await this.ordersService.create(createOrderDto,user,proforma.id,proforma.items.map(line=>line.marginException));

    return {
      proforma: await this.findOne(id),
      order,
    };
  }
}
