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
import { CreateProformaInvoiceDto } from './dto/create-proforma-invoice.dto';
import { UpdateProformaInvoiceDto } from './dto/update-proforma-invoice.dto';
import { CreateProformaInvoiceItemDto } from './dto/create-proforma-invoice-item.dto';
import { OrdersService } from 'src/orders/orders.service';
import { CreateOrderDto } from 'src/orders/dto/create-order.dto';

const EDITABLE_STATUSES = new Set(['Draft', 'Sent']);
const ACCEPTABLE_STATUSES = new Set(['Draft', 'Sent']);
const CONVERTIBLE_STATUSES = new Set(['Accepted']);
const PRICE_EPSILON = 0.0001;

@Injectable()
export class ProformaInvoicesService {
  constructor(
    @InjectRepository(ProformaInvoice)
    private readonly proformaRepository: Repository<ProformaInvoice>,
    @InjectRepository(ProformaInvoiceItem)
    private readonly proformaItemRepository: Repository<ProformaInvoiceItem>,
    @InjectRepository(Pricing)
    private readonly pricingRepository: Repository<Pricing>,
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

  private assertPricesEditable(proforma: ProformaInvoice) {
    if (proforma.pricesLocked || !EDITABLE_STATUSES.has(proforma.status)) {
      throw new BadRequestException(
        'Prices are locked on this proforma and cannot be changed',
      );
    }
  }

  private isOverridden(quoted: number, list: number) {
    return Math.abs(quoted - list) > PRICE_EPSILON;
  }

  private async resolveLinePricing(item: CreateProformaInvoiceItemDto) {
    const quotedUnitPrice = parseFloat((item.unitPrice || 0).toString());
    let listUnitPrice =
      item.listUnitPrice != null
        ? parseFloat(item.listUnitPrice.toString())
        : NaN;

    if (Number.isNaN(listUnitPrice)) {
      const pricing = await this.pricingRepository.findOne({
        where: { id: item.pricingId },
      });
      listUnitPrice = pricing
        ? parseFloat((pricing.sellingPrice || 0).toString())
        : quotedUnitPrice;
    }

    const isPriceOverridden =
      item.isPriceOverridden != null
        ? !!item.isPriceOverridden
        : this.isOverridden(quotedUnitPrice, listUnitPrice);

    return { quotedUnitPrice, listUnitPrice, isPriceOverridden };
  }

  private async mapItems(
    proformaId: string,
    items: CreateProformaInvoiceItemDto[],
  ) {
    return Promise.all(
      items.map(async (item) => {
        const { quotedUnitPrice, listUnitPrice, isPriceOverridden } =
          await this.resolveLinePricing(item);

        return this.proformaItemRepository.create({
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

  async create(dto: CreateProformaInvoiceDto) {
    if (!dto.customerId) {
      throw new BadRequestException('Customer ID is required');
    }
    if (!dto.series) {
      throw new BadRequestException('Series is required');
    }
    this.validateItems(dto.items);

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const proforma = this.proformaRepository.create({
        series: dto.series,
        customerId: dto.customerId,
        status: dto.status || 'Draft',
        issueDate: dto.issueDate ? new Date(dto.issueDate) : new Date(),
        validUntil: dto.validUntil ? new Date(dto.validUntil) : null,
        deliveryDate: dto.deliveryDate ? new Date(dto.deliveryDate) : null,
        orderSource: dto.orderSource || 'Proforma',
        totalAmount: parseFloat((dto.totalAmount || 0).toString()),
        tax: parseFloat((dto.tax || 0).toString()),
        grandTotal: parseFloat((dto.grandTotal || 0).toString()),
        totalQuantity: parseFloat((dto.totalQuantity || 0).toString()),
        internalNote: dto.internalNote || '',
        fileNames: dto.fileNames || [],
        salesPartnersId: dto.salesPartnersId || dto.salesPartner?.id || null,
        pricesLocked: false,
        pricesLockedAt: null,
      });

      const saved = await queryRunner.manager.save(ProformaInvoice, proforma);
      const items = await this.mapItems(saved.id, dto.items);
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

  async update(id: string, dto: UpdateProformaInvoiceDto) {
    const existing = await this.findOne(id);
    if (!EDITABLE_STATUSES.has(existing.status)) {
      throw new BadRequestException(
        `Proforma in status "${existing.status}" cannot be edited`,
      );
    }

    if (dto.items) {
      this.assertPricesEditable(existing);
      this.validateItems(dto.items);
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      existing.series = dto.series ?? existing.series;
      existing.customerId = dto.customerId ?? existing.customerId;
      existing.status = dto.status ?? existing.status;
      existing.issueDate = dto.issueDate
        ? new Date(dto.issueDate)
        : existing.issueDate;
      existing.validUntil = dto.validUntil
        ? new Date(dto.validUntil)
        : existing.validUntil;
      existing.deliveryDate = dto.deliveryDate
        ? new Date(dto.deliveryDate)
        : existing.deliveryDate;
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
      existing.fileNames = dto.fileNames ?? existing.fileNames;
      existing.salesPartnersId =
        dto.salesPartnersId ||
        dto.salesPartner?.id ||
        existing.salesPartnersId;

      await queryRunner.manager.save(ProformaInvoice, existing);

      if (dto.items) {
        await queryRunner.manager.delete(ProformaInvoiceItem, {
          proformaInvoiceId: id,
        });
        const items = await this.mapItems(id, dto.items);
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

  async markSent(id: string) {
    const existing = await this.findOne(id);
    if (existing.status !== 'Draft') {
      throw new BadRequestException('Only draft proformas can be marked as Sent');
    }
    existing.status = 'Sent';
    await this.proformaRepository.save(existing);
    return this.findOne(id);
  }

  /**
   * Customer acceptance freezes commercial terms (ERP standard).
   * After this, prices cannot be edited; conversion uses the snapshot.
   */
  async accept(id: string) {
    const existing = await this.findOne(id);
    if (!ACCEPTABLE_STATUSES.has(existing.status)) {
      throw new BadRequestException(
        `Proforma in status "${existing.status}" cannot be accepted`,
      );
    }
    if (!existing.items?.length) {
      throw new BadRequestException('Cannot accept a proforma with no items');
    }

    const now = new Date();
    existing.status = 'Accepted';
    existing.acceptedAt = now;
    existing.pricesLocked = true;
    existing.pricesLockedAt = now;
    await this.proformaRepository.save(existing);
    return this.findOne(id);
  }

  async reject(id: string) {
    const existing = await this.findOne(id);
    if (!ACCEPTABLE_STATUSES.has(existing.status)) {
      throw new BadRequestException(
        `Proforma in status "${existing.status}" cannot be rejected`,
      );
    }
    existing.status = 'Rejected';
    await this.proformaRepository.save(existing);
    return this.findOne(id);
  }

  async convertToOrder(id: string) {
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

    const createOrderDto: CreateOrderDto = {
      series: proforma.series,
      customerId: proforma.customerId,
      status: 'Pending',
      orderDate: new Date(),
      orderSource: proforma.orderSource || 'Proforma',
      deliveryDate: proforma.deliveryDate || new Date(),
      totalAmount: proforma.totalAmount,
      tax: proforma.tax,
      grandTotal: proforma.grandTotal,
      totalQuantity: proforma.totalQuantity,
      internalNote: proforma.internalNote,
      fileNames: proforma.fileNames || [],
      adminApproval: false,
      customer: undefined,
      salesPartner: proforma.salesPartnersId
        ? ({ id: proforma.salesPartnersId } as any)
        : undefined,
      orderItems: proforma.items.map((item) => {
        let components;
        try {
          components = item.componentsJson
            ? JSON.parse(item.componentsJson)
            : undefined;
        } catch {
          components = undefined;
        }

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
          totalAmount: item.totalAmount,
          adminApproval: false,
          uomId: item.uomId,
          quantity: item.quantity,
          // Locked quoted commercial amounts — do not reprice from catalog
          unitPrice: item.unitPrice,
          sales: item.totalAmount,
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
        totalAmount: proforma.grandTotal,
        remainingAmount: proforma.grandTotal,
        forcePayment: false,
        transactions: [],
      } as any,
    };

    const order = await this.ordersService.create(createOrderDto);

    proforma.status = 'Converted';
    proforma.convertedOrderId = order.id;
    proforma.convertedAt = new Date();
    await this.proformaRepository.save(proforma);

    return {
      proforma: await this.findOne(id),
      order,
    };
  }
}
