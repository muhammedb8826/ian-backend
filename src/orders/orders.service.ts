import { ForbiddenException } from '@nestjs/common';
import { resizeApprovedCosts, quoteMarkup, effectiveLineCost, resolveCosts, checkMargin, netShare } from '../pricing/line-margin';
import { lineCost, allocatedSale } from '../reports/line-values';
import { requireSellableLines } from '../items/eligibility';
import {checkCredit} from '../customers/credit';
import {workflowNotifications} from './notifications';
import { convertStock } from '../stock-conversion';
import {requirePaymentMethod} from '../common/payment-method';
import {productionStatuses,allow,record,checkCustomer,saveFinance,nextDepartment,Staff} from './handoff';
import { ConflictException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { Order } from '../entities/order.entity';
import { Pricing } from 'src/entities/pricing.entity';
import { OrderItems } from 'src/entities/order-item.entity';
import { PaymentTerm } from 'src/entities/payment-term.entity';
import { PaymentTransaction } from 'src/entities/payment-transaction.entity';
import { Commission } from 'src/entities/commission.entity';
import { CommissionTransaction } from 'src/entities/commission-transaction.entity';
import { FixedCost } from 'src/entities/fixed-cost.entity';
import { Item } from 'src/entities/item.entity';
import { UOM } from 'src/entities/uom.entity';
import { UnitCategory } from 'src/entities/unit-category.entity';
import { OrderItemComponent } from 'src/entities/order-item-component.entity';
import { Customer } from 'src/entities/customer.entity';
import { CreateOrderItemComponentDto } from 'src/order-items/dto/create-order-item-component.dto';
import { PricingService } from 'src/pricing/pricing.service';
import { BomService } from 'src/bom/bom.service';
import { CreditTerm } from 'src/enums/credit-term.enum';
import { CustomerType } from 'src/enums/customer-type.enum';
import {
  creditTermFromLegacyForcePayment,
  normalizeCreditTerm,
} from 'src/common/credit-term.util';

@Injectable()
export class OrdersService {
  private dayStamp(value: Date | string) {
    const d = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(d.getTime())) {
      throw new BadRequestException('Enter a valid date');
    }
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  }

  private validateOrderDates(
    orderDate?: Date | string | null,
    deliveryDate?: Date | string | null,
  ) {
    if (orderDate == null || orderDate === '') {
      throw new BadRequestException('Order date is required');
    }
    if (deliveryDate == null || deliveryDate === '') {
      throw new BadRequestException('Delivery date is required');
    }
    if (this.dayStamp(deliveryDate) < this.dayStamp(orderDate)) {
      throw new BadRequestException(
        'Delivery date cannot be earlier than the order date',
      );
    }
  }

  constructor(
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(Pricing)
    private readonly pricingRepository: Repository<Pricing>,
    @InjectRepository(OrderItems)
    private readonly orderItemsRepository: Repository<OrderItems>,
    @InjectRepository(PaymentTerm)
    private readonly paymentTermRepository: Repository<PaymentTerm>,
    @InjectRepository(PaymentTransaction)
    private readonly paymentTransactionRepository: Repository<PaymentTransaction>,
    @InjectRepository(Commission)
    private readonly commissionRepository: Repository<Commission>,
    @InjectRepository(CommissionTransaction)
    private readonly commissionTransactionRepository: Repository<CommissionTransaction>,
    @InjectRepository(FixedCost)
    private readonly fixedCostRepository: Repository<FixedCost>,
    @InjectRepository(Item)
    private readonly itemRepository: Repository<Item>,
    @InjectRepository(OrderItemComponent)
    private readonly orderItemComponentRepository: Repository<OrderItemComponent>,
    @InjectRepository(UOM)
    private readonly uomRepository: Repository<UOM>,
    @InjectRepository(UnitCategory)
    private readonly unitCategoryRepository: Repository<UnitCategory>,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    private readonly bomService: BomService,
    private readonly pricingCosts: PricingService,
    private readonly dataSource: DataSource,
  ) {}

  private resolveCreditTerm(
    paymentTermData: {
      creditTerm?: string | CreditTerm;
      forcePayment?: boolean;
    } | null
      | undefined,
    customerType?: CustomerType | string | null,
  ): CreditTerm {
    if (paymentTermData?.creditTerm) {
      return normalizeCreditTerm(paymentTermData.creditTerm);
    }
    // Legacy: only forcePayment=true maps to full_payment.
    // forcePayment=false must not silently unlock full_credit (0%).
    const fromForce = creditTermFromLegacyForcePayment(
      paymentTermData?.forcePayment,
    );
    if (fromForce) return fromForce;

    return customerType === CustomerType.COMPANY
      ? CreditTerm.ADVANCE_50
      : CreditTerm.FULL_PAYMENT;
  }

  /**
   * Resolves stored line total. Clients often send totalCost: 0 as a placeholder; treat that as
   * "derive from quantity * unitCost" when that product is positive.
   */
  private resolveComponentLineTotal(component: {
    quantity?: number;
    unitCost?: number;
    totalCost?: number;
  }): number {
    const qty = parseFloat((component.quantity ?? 0).toString());
    const unitCost = parseFloat((component.unitCost ?? 0).toString());
    const computed = qty * unitCost;

    if (component.totalCost === undefined || component.totalCost === null) {
      return computed;
    }
    const explicit = parseFloat(component.totalCost.toString());
    if (Number.isNaN(explicit)) {
      return computed;
    }
    if (explicit === 0 && computed > 0) {
      return computed;
    }
    return explicit;
  }

  private calculateComponentsTotalCost(components?: Array<{ quantity?: number; unitCost?: number; totalCost?: number }>): number {
    if (!components || components.length === 0) {
      return 0;
    }

    return components.reduce((sum, component) => sum + this.resolveComponentLineTotal(component), 0);
  }

  private buildOrderItemComponents(orderItemId: string, components?: CreateOrderItemComponentDto[]) {
    if (!components || components.length === 0) {
      return [];
    }

    return components.map(component =>
      this.orderItemComponentRepository.create({
        orderItemId,
        itemId: component.itemId,
        uomId: component.uomId,
        quantity: parseFloat((component.quantity || 0).toString()),
        unitCost: parseFloat((component.unitCost || 0).toString()),
        unitSellingPrice: component.unitSellingPrice != null
          ? parseFloat(component.unitSellingPrice.toString())
          : null,
        totalCost: this.resolveComponentLineTotal(component),
        description: component.description || '',
        notes: component.notes || '',
      }),
    );
  }

  async finance(id:string,body:any,user:Staff){return this.dataSource.transaction('READ COMMITTED',m=>saveFinance(m,id,body,user))}
 async create(createOrderDto: CreateOrderDto,user:Staff,proformaId?:string,marginExceptions:readonly boolean[] = []) {
 allow(user,'RECEPTION');
 if(!proformaId)throw new BadRequestException('Create and accept a proforma before converting it to an order.');
 const terms=Array.isArray(createOrderDto.paymentTerm)?createOrderDto.paymentTerm[0]:createOrderDto.paymentTerm;
 if(terms?.transactions?.some(t=>Number(t.amount)>0))throw new BadRequestException('Finance records payment after approval');
 if(!(Number(createOrderDto.grandTotal)>0))throw new BadRequestException('Order total must be positive');
    // Validate required fields
    if (!createOrderDto.customerId) {
      throw new BadRequestException('Customer ID is required');
    }
    if (!createOrderDto.orderItems || createOrderDto.orderItems.length === 0) {
      throw new BadRequestException('At least one order item is required');
    }
    if (!createOrderDto.series) {
      throw new BadRequestException('Series is required');
    }

    const customer = await this.customerRepository.findOne({
      where: { id: createOrderDto.customerId },
    });
    if (!customer) {
      throw new BadRequestException('Customer not found');
    }
    if (!customer.fullName?.trim()) {
      throw new BadRequestException(
        'Customer representative name is required before creating a job',
      );
    }
    if (!customer.customerType) {
      throw new BadRequestException(
        'Customer type (walk-in or company) is required before creating a job',
      );
    }

    // Validate order items
    for (const item of createOrderDto.orderItems) {
      if (!item.itemId) {
        throw new BadRequestException('Item ID is required for all order items');
      }
      
      // Check for either serviceId (regular service) or nonStockServiceId (non-stock service)
      if (!item.serviceId && !item.nonStockServiceId) {
        throw new BadRequestException('Either Service ID or Non-Stock Service ID is required for all order items');
      }
      
      // If it's a non-stock service, ensure isNonStockService is set to true
      if (item.nonStockServiceId && !item.isNonStockService) {
        throw new BadRequestException('isNonStockService must be true when nonStockServiceId is provided');
      }
      
      // If it's a regular service, ensure isNonStockService is false or not set
      if (item.serviceId && item.isNonStockService) {
        throw new BadRequestException('isNonStockService must be false when serviceId is provided');
      }
      
      if (!item.pricingId) {
        throw new BadRequestException('Pricing ID is required for all order items');
      }
      if (!item.uomId) {
        throw new BadRequestException('UOM ID is required for all order items');
      }
      if (!item.baseUomId) {
        throw new BadRequestException('Base UOM ID is required for all order items');
      }
      }

      const orderItemsWithResolvedComponents = await Promise.all(
        createOrderDto.orderItems.map(async item => {
          const resolvedComponents =
            item.components && item.components.length > 0
              ? item.components
              : await this.bomService.toOrderItemComponents(
                  item.itemId,
                  parseFloat((item.quantity || 0).toString()),
                );
          return { item, resolvedComponents };
        }),
      );

      const queryRunner = this.dataSource.createQueryRunner();
      await queryRunner.connect();
      await queryRunner.startTransaction('READ COMMITTED');

    try {
      // Validate pricingId for each orderItem
      await requireSellableLines(queryRunner.manager, createOrderDto.orderItems);
      const orderItemsWithPricing = createOrderDto.orderItems.filter(item => item.pricingId);
      for (const item of orderItemsWithPricing) {
        const pricingExists = await this.pricingRepository.findOne({
          where: { id: item.pricingId },
        });
        if (!pricingExists) {
          throw new ConflictException(`Pricing with id ${item.pricingId} not found.`);
        }
      }

      // Only the existing conversion path can carry approval into a new order.
 const [quote]=await queryRunner.query("SELECT series,customerId,status,pricesLocked,approvedBy,convertedOrderId,grandTotal FROM proforma_invoices WHERE id=? FOR UPDATE",[proformaId]);
 if(!quote||quote.status!=='Accepted'||!quote.pricesLocked||quote.convertedOrderId||quote.customerId!==customer.id||quote.series!==createOrderDto.series||Math.abs(quote.grandTotal-createOrderDto.grandTotal)>.01)throw new ConflictException('Proforma changed or already converted. Refresh the order.');
 if(!customer.phone?.trim())throw new BadRequestException('Representative contact required');
 this.validateOrderDates(createOrderDto.orderDate, createOrderDto.deliveryDate);
 const handoff:import('./handoff').Handoff={customerId:customer.id,proforma:proformaId,history:[]};
 
      // Lock the customer before inserting an order takes a shared foreign-key lock.
      const creditTerm=this.resolveCreditTerm(terms,customer.customerType);
      await checkCredit(queryRunner.manager,customer.id,creditTerm,Number(createOrderDto.grandTotal));
      const order = this.orderRepository.create({
        series:createOrderDto.series,handoff,
        customerId: createOrderDto.customerId,
        status:'Pending',
        orderDate: new Date(createOrderDto.orderDate),
        deliveryDate: new Date(createOrderDto.deliveryDate),
        orderSource: createOrderDto.orderSource,
        totalAmount: parseFloat((createOrderDto.totalAmount || 0).toString()),
        tax: parseFloat((createOrderDto.tax || 0).toString()),
        grandTotal: parseFloat((createOrderDto.grandTotal || 0).toString()),
        totalQuantity: parseFloat((createOrderDto.totalQuantity || 0).toString()),
        internalNote: createOrderDto.internalNote,
        fileNames: createOrderDto.fileNames || [],
        adminApproval:true,
        salesPartnersId: createOrderDto.salesPartner?.id,
      });

      record(order,user,'Converted accepted proforma '+quote.series);
 if(quote?.approvedBy)record(order,{id:quote.approvedBy,roles:'SUPERVISOR'},'Approval carried from proforma');
 const savedOrder = await queryRunner.manager.save(Order, order);
 await queryRunner.query("UPDATE proforma_invoices SET convertedOrderId=?,convertedAt=NOW(),status='Converted' WHERE id=?",[savedOrder.id,proformaId]);

      // Create order items with calculated totalCost and sales
      const orderItems = await Promise.all(orderItemsWithResolvedComponents.map(async ({ item, resolvedComponents },index) => {
        const width = item.width ? parseFloat(item.width.toString()) : null;
        const height = item.height ? parseFloat(item.height.toString()) : null;
        const quantity = parseFloat((item.quantity || 0).toString());

        // Determine which service ID to use for calculations
        const serviceIdForCalculation = item.isNonStockService ? item.nonStockServiceId : item.serviceId;

        // Only calculate pricing if service information is provided
        const stock = item.isNonStockService || item.nonStockServiceId ? null :
          await convertStock(queryRunner.manager,item,{width,height});
        let totalCostResult = { totalCost: 0, unit: 0, baseUomId: item.baseUomId || item.uomId };
        let salesResult = { sales: 0, unit: 0, baseUomId: item.baseUomId || item.uomId };
        const componentsTotalCost = this.calculateComponentsTotalCost(resolvedComponents);

        if (serviceIdForCalculation) {
          try {
            // Calculate totalCost and sales using the new methods
            totalCostResult = await this.calculateTotalCost(
              item.itemId,
              serviceIdForCalculation,
              item.uomId,
              width,
              height,
              quantity,
              item.isNonStockService
            );

            salesResult = await this.calculateSales(
              item.itemId,
              serviceIdForCalculation,
              item.uomId,
              width,
              height,
              quantity
            );
          } catch (error) {
            console.warn(`Pricing calculation failed for item ${item.itemId}:`, error.message);
            // Continue with default values if pricing calculation fails
          }
        }

        // Conversion uses the locked, server-loaded proforma, including admin exceptions.
        const {costOverride,costBreakdown,mergeStandardCost} = resolveCosts(item,user.roles,item);
        const totalCost = await effectiveLineCost(costOverride,mergeStandardCost,()=> this.pricingCosts.orderCost(queryRunner.manager,item,
          resolvedComponents?.length > 0 ? componentsTotalCost : totalCostResult.totalCost || 0));

        if (!marginExceptions[index])
          checkMargin(user.roles,item.totalAmount,totalCost,netShare(createOrderDto.orderItems,createOrderDto.grandTotal,createOrderDto.tax));
        return this.orderItemsRepository.create({
          orderId: savedOrder.id,
          itemId: item.itemId,
          serviceId: item.isNonStockService ? null : item.serviceId,
          nonStockServiceId: item.isNonStockService ? item.nonStockServiceId : null,
          isNonStockService: item.isNonStockService || false,
          width: width,
          height: height,
          discount: parseFloat((item.discount || 0).toString()),
          level: parseFloat((item.level || 0).toString()),
          totalAmount: parseFloat((item.totalAmount || 0).toString()),
          adminApproval:true,
          uomId: item.uomId,
          quantity: quantity,
          unitPrice: parseFloat((item.unitPrice || 0).toString()),
          description: item.description || '',
          isDiscounted: item.isDiscounted || false,
          status:'Received',
          pricingId: item.pricingId,
          unit: stock?.unit ?? (totalCostResult.unit || Number(item.unit || 0)),
          baseUomId: stock?.baseUomId || totalCostResult.baseUomId || item.baseUomId || item.uomId,
          totalCost,
          quoteMarkup: quoteMarkup(item.quoteMarkup), mergeStandardCost, costBreakdown, costOverride, costCaptured: true,
          // Prefer explicit quoted sales (proforma convert / price override)
          // over a live price-list recalculation. Fall back to totalAmount /
          // unitPrice so converted orders never land with zero revenue.
          sales: (() => {
            const quotedSales =
              item.sales != null ? parseFloat(item.sales.toString()) : NaN;
            if (Number.isFinite(quotedSales) && quotedSales > 0) {
              return quotedSales;
            }
            const fromTotal = parseFloat((item.totalAmount || 0).toString());
            if (Number.isFinite(fromTotal) && fromTotal > 0) return fromTotal;
            const fromUnit = parseFloat((item.unitPrice || 0).toString());
            if (Number.isFinite(fromUnit) && fromUnit > 0) return fromUnit;
            return salesResult.sales || 0;
          })(),
        });
      }));

      const savedOrderItems = await queryRunner.manager.save(OrderItems, orderItems);
      const components = savedOrderItems.flatMap((savedOrderItem, index) =>
        this.buildOrderItemComponents(savedOrderItem.id, orderItemsWithResolvedComponents[index]?.resolvedComponents),
      );

      if (components.length > 0) {
        await queryRunner.manager.save(OrderItemComponent, components);
      }

      // Stock reduction is now handled when status changes to "Printed" in the order items service
      // Removed stock reduction from order creation


 await queryRunner.manager.save(PaymentTerm,{orderId:savedOrder.id,totalAmount:0,remainingAmount:order.grandTotal,status:'Not Paid',creditTerm,forcePayment:creditTerm===CreditTerm.FULL_PAYMENT});

      // Create commission if provided
      if (createOrderDto.commission) {
        if(createOrderDto.commission.transactions?.some(t=>t.status?.toLowerCase()==='paid')||Number(createOrderDto.commission.paidAmount)>0)throw new ConflictException('Post commissions through Finance');
        const commission = this.commissionRepository.create({
          orderId: savedOrder.id,
          salesPartnerId: createOrderDto.commission.salesPartnerId,
          totalAmount: parseFloat((createOrderDto.commission.totalAmount || 0).toString()),
          paidAmount: parseFloat((createOrderDto.commission.paidAmount || 0).toString()),
        });

        const savedCommission = await queryRunner.manager.save(Commission, commission);

        // Create commission transactions if provided
        if (createOrderDto.commission.transactions?.length > 0) {
          for(const tx of createOrderDto.commission.transactions)await requirePaymentMethod(queryRunner.manager,tx.paymentMethod);
          const commissionTransactions = createOrderDto.commission.transactions.map(transaction =>
            this.commissionTransactionRepository.create({
              commissionId: savedCommission.id,
              date: transaction.date ? new Date(transaction.date) : new Date(),
              amount: parseFloat((transaction.amount || 0).toString()),
              percentage: parseFloat((transaction.percentage || 0).toString()),
              paymentMethod: transaction.paymentMethod,
              reference: transaction.reference,
              status: transaction.status,
              description: transaction.description,
            })
          );

          await queryRunner.manager.save(CommissionTransaction, commissionTransactions);
        }
      }

      await queryRunner.commitTransaction();

      // Return the complete order with all relations
      return await this.orderRepository.findOne({
        where: { id: savedOrder.id },
        relations: [
          'customer', 
          'orderItems', 
          'orderItems.components',
          'orderItems.components.item',
          'orderItems.components.uom',
          'paymentTerm', 
          'paymentTerm.transactions',
          'commission', 
          'commission.transactions',
          'salesPartner'
        ],
      });

    } catch (error) {
      if(queryRunner.isTransactionActive)await queryRunner.rollbackTransaction();
 if(error instanceof ForbiddenException||error instanceof ConflictException||error instanceof BadRequestException)throw error;
      console.error('Error creating order:', error);

      if (error.code === 'ER_DUP_ENTRY') {
        throw new ConflictException('Unique constraint failed. Please check your data.');
      }

      // Log more detailed error information
      console.error('Error details:', {
        message: error.message,
        stack: error.stack,
        code: error.code,
        sqlMessage: error.sqlMessage
      });

      throw new Error(`An unexpected error occurred: ${error.message}`);
    } finally {
      await queryRunner.release();
    }
  }

  async findAll(skip: number, take: number, search?: string, startDate?: string, endDate?: string, item1?: string, item2?: string, item3?: string, deliveryDate?: string, paymentStatus?: string, status?: string) {
    const queryBuilder = this.orderRepository
      .createQueryBuilder('order')
      .leftJoinAndSelect('order.customer', 'customer')
      .leftJoinAndSelect('order.orderItems', 'orderItems')
      .leftJoinAndSelect('orderItems.item', 'orderItemsItem')
      .leftJoinAndSelect('orderItems.components', 'orderItemsComponents')
      .leftJoinAndSelect('orderItemsComponents.item', 'orderItemsComponentItem')
      .leftJoinAndSelect('orderItemsComponents.uom', 'orderItemsComponentUom')
      .leftJoinAndSelect('orderItems.pricing', 'orderItemsPricing')
      .leftJoinAndSelect('orderItems.service', 'orderItemsService')
      .leftJoinAndSelect('orderItems.nonStockService', 'orderItemsNonStockService')
      .leftJoinAndSelect('order.paymentTerm', 'paymentTerm')
      .leftJoinAndSelect('paymentTerm.transactions', 'paymentTransactions')
      .leftJoinAndSelect('order.commission', 'commission')
      .leftJoinAndSelect('commission.transactions', 'commissionTransactions')
      .leftJoinAndSelect('order.salesPartner', 'salesPartner')
      .orderBy('order.createdAt', 'DESC')
      .addOrderBy('order.id', 'DESC')
      .skip(Number(skip))
      .take(Number(take));

    // Handle search filter
    if (search) {
      queryBuilder.where(
        '(order.id LIKE :search OR order.series LIKE :search OR customer.fullName LIKE :search OR customer.phone LIKE :search OR orderItems.description LIKE :search OR paymentTransactions.reference LIKE :search OR commissionTransactions.reference LIKE :search OR salesPartner.fullName LIKE :search)',
        { search: `%${search}%` }
      );
    }

    // Handle date range filter
    if (startDate) queryBuilder.andWhere('order.orderDate >= :startDate', { startDate: startDate });
    if (endDate) queryBuilder.andWhere('order.orderDate < DATE_ADD(DATE(:endDate), INTERVAL 1 DAY)', { endDate: endDate });

    if (deliveryDate) {
      queryBuilder.andWhere('order.deliveryDate >= :deliveryDate AND order.deliveryDate < DATE_ADD(:deliveryDate, INTERVAL 1 DAY)', { deliveryDate });
    }
    if (status) queryBuilder.andWhere('order.status = :status', {status});
    if (paymentStatus) queryBuilder.andWhere('paymentTerm.status = :paymentStatus', { paymentStatus });

    // Collect the provided item names into an array
    const orderItemNames = [item1, item2, item3].filter(Boolean);

    // Handle order item names filter
    if (orderItemNames.length > 0) {
      const itemConditions = orderItemNames.map((name, index) => 
        `orderItemsItem.name LIKE :item${index}`
      ).join(' OR ');
      
      queryBuilder.andWhere(`(${itemConditions})`);
      
      orderItemNames.forEach((name, index) => {
        queryBuilder.setParameter(`item${index}`, `%${name}%`);
      });
    }

    const [orders, total] = await queryBuilder.getManyAndCount();

    // Count each order once even when it has multiple items or transactions.
    const matching = queryBuilder.clone().skip(undefined).take(undefined).orderBy()
      .select('order.id', 'id').addSelect('order.grandTotal', 'amount').distinct(true);
    const grandTotalResult = await this.orderRepository.manager.createQueryBuilder()
      .select('SUM(matched.amount)', 'grandTotalSum')
      .from('(' + matching.getQuery() + ')', 'matched')
      .setParameters(matching.getParameters())
      .getRawOne();
    const grandTotalSum = grandTotalResult?.grandTotalSum || 0;

    return {
      orders,
      total,
      grandTotalSum,
    };
  }

  notifications(user:Staff) {
    return workflowNotifications(this.orderRepository.manager,user);
  }

  async findAllOrders(user: Staff) {
    if (user.roles === 'OPERATOR') {
      // Filter by the authenticated operator, including when assignment.user is absent in the UI.
      return this.orderRepository.createQueryBuilder('job')
        .innerJoinAndSelect('job.orderItems', 'line')
        .innerJoin('line.item', 'material')
        .innerJoin('user_machine', 'assignment', 'assignment.machineId = material.machineId AND assignment.userId = :userId', {userId:user.id})
        .where('job.adminApproval = true')
        .andWhere("JSON_UNQUOTE(JSON_EXTRACT(job.handoff, '$.released')) = 'true'")
        .andWhere('line.status IN (:...statuses)', {statuses:[...productionStatuses,'Completed','Delivered']})
        .orderBy('job.createdAt','DESC')
        .getMany();
    }
    return this.orderRepository.find({
      relations: [
        'customer', 
        'orderItems', 
        'orderItems.components',
        'orderItems.components.item',
        'orderItems.components.uom',
        'orderItems.pricing',
        'orderItems.service',
        'orderItems.nonStockService',
        'paymentTerm', 
        'paymentTerm.transactions',
        'commission', 
        'commission.transactions',
        'commission.salesPartner',
        'salesPartner'
      ],
      order: {
        createdAt: 'DESC',
        orderItems: {
          createdAt: 'DESC'
        }
      }
    });
  }

  async findOne(id: string) {
    const order = await this.orderRepository.findOne({
      where: { id },
      relations: [
        'customer',
        'orderItems',
        'orderItems.components',
        'orderItems.components.item',
        'orderItems.components.uom',
        'orderItems.pricing',
        'orderItems.service',
        'orderItems.nonStockService',
        'paymentTerm',
        'paymentTerm.transactions',
        'commission',
        'commission.transactions',
        'commission.salesPartner',
        'salesPartner',
      ],
    });
    if (!order) return order;
    return {
      ...order,
      nextDepartment: nextDepartment(order, order.orderItems || []),
    };
  }

  async update(id: string, updateOrderDto: UpdateOrderDto,user:Staff) {
 allow(user,'RECEPTION','SUPERVISOR');
 const approve=user.roles!=='RECEPTION';
    const { orderItems, paymentTerm, commission, salesPartner, ...orderData } = updateOrderDto;

    // Fetch the existing order and related data
    const existingOrder = await this.orderRepository.findOne({
      where: { id },
      relations: [
        'orderItems',
        'orderItems.components',
        'paymentTerm', 
        'paymentTerm.transactions',
        'commission', 
        'commission.transactions',
        'commission.salesPartner',
        'salesPartner'
      ],
    });

    if (!existingOrder) {
      throw new Error('Order not found');
    }

    // Validate missing fields for commission
    if (commission) {
      if (!commission.salesPartnerId) {
        throw new ConflictException('Sales partner for commission is missing.');
      }
      if (!commission.transactions || commission.transactions.length === 0) {
        throw new ConflictException('Commission transactions are missing.');
      }
      commission.transactions.forEach((transaction, index) => {
        if (!transaction.paymentMethod) {
          throw new ConflictException(`Payment method for commission transaction #${index + 1} is missing.`);
        }
        if (transaction.amount === null || transaction.amount === 0) {
          throw new ConflictException(`Amount for commission transaction #${index + 1} is missing.`);
        }
        if (transaction.percentage === null || transaction.percentage === 0) {
          throw new ConflictException(`Percentage for commission transaction #${index + 1} is missing.`);
        }
        if (transaction.date === null) {
          throw new ConflictException(`Date for commission transaction #${index + 1} is missing.`);
        }
        if (transaction.reference === null) {
          throw new ConflictException(`Reference for commission transaction #${index + 1} is missing.`);
        }
        if (transaction.status === null) {
          throw new ConflictException(`Status for commission transaction #${index + 1} is missing.`);
        }
      });
    }

    if(!orderItems?.length||!(Number(orderData.grandTotal)>0))throw new BadRequestException('Order lines and positive total required');
 if(orderItems.some(i=>i.id&&!existingOrder.orderItems.some(old=>old.id===i.id)))throw new ConflictException('Order line mismatch');
    // Extract existing IDs for comparison
    const existingOrderItemIds = existingOrder.orderItems.map(item => item.id);
    const newOrderItemIds = orderItems.map(item => item.id);
    const orderItemsToDelete = existingOrderItemIds.filter(id => !newOrderItemIds.includes(id));

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction('READ COMMITTED');

    try {
      const current=await queryRunner.manager.findOneOrFail(Order,{where:{id},lock:{mode:'pessimistic_write'}});
 checkCustomer(current,orderData.customerId);
 if(current.adminApproval&&!approve)throw new ConflictException('Only the supervisor may revise an approved order');
 const [quote]=await queryRunner.query('SELECT id,customerId FROM proforma_invoices WHERE convertedOrderId=?',[id]);
 if(quote)checkCustomer(current,quote.customerId);
 const request=orderData.internalNote?.trim();
 if(!request&&!quote)throw new ConflictException('Customer request required');
 if(current.handoff?.released||existingOrder.orderItems.some(l=>l.quantityProduced>0||l.quantityDelivered>0))throw new ConflictException('Production specifications are locked after Finance release');
 const term=await queryRunner.manager.findOneOrFail(PaymentTerm,{where:{orderId:id}});
 if(Number(term.totalAmount)>Number(orderData.grandTotal))throw new ConflictException('Review existing payments before reducing price');
 this.validateOrderDates(
   orderData.orderDate ?? current.orderDate,
   orderData.deliveryDate ?? current.deliveryDate,
 );
 record(current,user,(approve?'Approved':'Revised')+' order / ETB '+current.grandTotal+' to '+orderData.grandTotal);
 current.handoff.request=quote?undefined:request;current.handoff.proforma=quote?.id;
 
      await queryRunner.manager.update(Order, id, {
        handoff:current.handoff,series:current.series,
        customerId: orderData.customerId,
        status:current.status,
        orderDate: orderData.orderDate ? new Date(orderData.orderDate) : current.orderDate,
        deliveryDate: orderData.deliveryDate ? new Date(orderData.deliveryDate) : current.deliveryDate,
        orderSource: orderData.orderSource,
        totalAmount: parseFloat((orderData.totalAmount || 0).toString()),
        tax: parseFloat((orderData.tax || 0).toString()),
        grandTotal: parseFloat((orderData.grandTotal || 0).toString()),
        totalQuantity: parseFloat((orderData.totalQuantity || 0).toString()),
        internalNote: orderData.internalNote,
        fileNames: orderData.fileNames || [],
        adminApproval:approve,
        salesPartnersId: salesPartner?.id,
      });

      // Delete order items that are no longer present
      if (orderItemsToDelete.length > 0) {
        // Stock restoration is now handled when status changes in the order items service
        // Removed stock restoration from order update
        
        await queryRunner.manager.delete(OrderItems, { id: In(orderItemsToDelete) });
      }

      await requireSellableLines(queryRunner.manager, orderItems);
      // Upsert order items with calculated totalCost and sales
      const share = netShare(orderItems,orderData.grandTotal,orderData.tax);
      for (const item of orderItems) {
        if (!item.pricingId) throw new BadRequestException('Choose catalog pricing for every order line.');
        const width = item.width != null ? parseFloat(item.width.toString()) : null;
        const height = item.height != null ? parseFloat(item.height.toString()) : null;
        const quantity = parseFloat((item.quantity || 0).toString());

        // Determine if this is a non-stock service
        const isNonStockService = item.isNonStockService || !!item.nonStockServiceId;
        const serviceId = isNonStockService ? item.nonStockServiceId : item.serviceId;

        // Only calculate pricing if service information is provided
        const stock = item.isNonStockService || item.nonStockServiceId ? null :
          await convertStock(queryRunner.manager,item,{width,height});
        let totalCostResult = { totalCost: 0, unit: 0, baseUomId: item.baseUomId || item.uomId };
        let salesResult = { sales: 0, unit: 0, baseUomId: item.baseUomId || item.uomId };
        const existingOrderItem = item.id
          ? existingOrder.orderItems.find(existingItem => existingItem.id === item.id)
          : undefined;

        let costComponents: Array<{ quantity?: number; unitCost?: number; totalCost?: number }> | undefined;
        let componentsToPersist: CreateOrderItemComponentDto[] | null = null;

        if (item.id) {
          if (item.components !== undefined) {
            costComponents = item.components;
            componentsToPersist = item.components;
          } else {
            costComponents = existingOrderItem?.components as
              | Array<{ quantity?: number; unitCost?: number; totalCost?: number }>
              | undefined;
          }
        } else {
          if (item.components !== undefined) {
            costComponents = item.components;
            componentsToPersist = item.components;
          } else {
            const fromBom = await this.bomService.toOrderItemComponents(item.itemId, quantity);
            costComponents = fromBom;
            componentsToPersist = fromBom;
          }
        }

        const componentsTotalCost = this.calculateComponentsTotalCost(costComponents);

        if (serviceId) {
          try {
            // Calculate totalCost and sales using the new methods
            totalCostResult = await this.calculateTotalCost(
              item.itemId,
              serviceId,
              item.uomId,
              width,
              height,
              quantity,
              isNonStockService
            );

            salesResult = await this.calculateSales(
              item.itemId,
              serviceId,
              item.uomId,
              width,
              height,
              quantity
            );
          } catch (error) {
            console.warn(`Pricing calculation failed for item ${item.itemId}:`, error.message);
            // Continue with default values if pricing calculation fails
          }
        }

        const approved = user.roles==='SUPERVISOR' && existingOrderItem?.costOverride!=null &&
          existingOrderItem.itemId===item.itemId && item.quoteMarkup!=null
          ? resizeApprovedCosts(existingOrderItem,
              (await convertStock(queryRunner.manager,existingOrderItem,existingOrderItem)).unit,
              stock?.unit ?? (await convertStock(queryRunner.manager,item,item)).unit)
          : existingOrderItem;
        const {costOverride,costBreakdown,mergeStandardCost} = resolveCosts(item,user.roles,approved);
        const totalCost = await effectiveLineCost(costOverride,mergeStandardCost,()=> this.pricingCosts.orderCost(queryRunner.manager,item,
          costComponents && costComponents.length > 0 ? componentsTotalCost : totalCostResult.totalCost || 0));
        checkMargin(user.roles,item.totalAmount,totalCost,share);
        if (!approve && existingOrderItem && (Number(item.unitPrice)!==Number(existingOrderItem.unitPrice) || Number(item.totalAmount)!==Number(existingOrderItem.totalAmount)))
          throw new ConflictException('Only an admin or supervisor can override an order price');

        if (item.id) {
          // Update existing order item
          await queryRunner.manager.update(OrderItems, item.id, {
            itemId: item.itemId,
            serviceId: isNonStockService ? null : item.serviceId,
            nonStockServiceId: isNonStockService ? item.nonStockServiceId : null,
            isNonStockService: isNonStockService,
            width: width,
            height: height,
            discount: parseFloat((item.discount || 0).toString()),
            level: parseFloat((item.level || 0).toString()),
            totalAmount: parseFloat((item.totalAmount || 0).toString()),
            adminApproval:approve,
            uomId: item.uomId,
            quantity: quantity,
            unitPrice: parseFloat((item.unitPrice || 0).toString()),
            description: item.description,
            isDiscounted: item.isDiscounted || false,
            status:'Received',
            pricingId: item.pricingId,
            unit: stock?.unit ?? (totalCostResult.unit || Number(item.unit || 0)),
            baseUomId: stock?.baseUomId || totalCostResult.baseUomId || item.baseUomId || item.uomId,
            totalCost,
            quoteMarkup: quoteMarkup(item.quoteMarkup), mergeStandardCost, costBreakdown, costOverride, costCaptured: true,
            sales: Number(item.totalAmount ?? salesResult.sales ?? 0),
          });

          if (item.components !== undefined) {
            await queryRunner.manager.delete(OrderItemComponent, { orderItemId: item.id });
            const components = this.buildOrderItemComponents(item.id, item.components);

            if (components.length > 0) {
              await queryRunner.manager.save(OrderItemComponent, components);
            }
          }
        } else {
          // Create new order item
          const savedOrderItem = await queryRunner.manager.save(OrderItems, {
            orderId: id,
            itemId: item.itemId,
            serviceId: isNonStockService ? null : item.serviceId,
            nonStockServiceId: isNonStockService ? item.nonStockServiceId : null,
            isNonStockService: isNonStockService,
            width: width,
            height: height,
            discount: parseFloat((item.discount || 0).toString()),
            level: parseFloat((item.level || 0).toString()),
            totalAmount: parseFloat((item.totalAmount || 0).toString()),
            adminApproval:approve,
            uomId: item.uomId,
            quantity: quantity,
            unitPrice: parseFloat((item.unitPrice || 0).toString()),
            description: item.description,
            isDiscounted: item.isDiscounted || false,
            status:'Received',
            pricingId: item.pricingId,
            unit: stock?.unit ?? (totalCostResult.unit || Number(item.unit || 0)),
            baseUomId: stock?.baseUomId || totalCostResult.baseUomId || item.baseUomId || item.uomId,
            totalCost,
            quoteMarkup: quoteMarkup(item.quoteMarkup), mergeStandardCost, costBreakdown, costOverride, costCaptured: true,
            sales: Number(item.totalAmount ?? salesResult.sales ?? 0),
          });

          const components = this.buildOrderItemComponents(savedOrderItem.id, componentsToPersist ?? []);

          if (components.length > 0) {
            await queryRunner.manager.save(OrderItemComponent, components);
          }
        }
      }

      // Commercial edits never replace payment history.
 if(Number(orderData.grandTotal)>Number(current.grandTotal))
   await checkCredit(queryRunner.manager,current.customerId,term.creditTerm,Number(orderData.grandTotal)-Number(term.totalAmount),id);
 await queryRunner.manager.update(PaymentTerm,term.id,{remainingAmount:Number(orderData.grandTotal)-Number(term.totalAmount)});
      // Handle commission
      if (commission) {
        if(existingOrder.commission?.some(c=>c.transactions?.some(t=>t.status?.toLowerCase()==='paid')) || commission.transactions?.some(t=>t.status?.toLowerCase()==='paid')||Number(commission.paidAmount)>0)throw new ConflictException('Posted commissions are locked. Use Finance to post payments.');
        // Delete existing commission and transactions if they exist
        if (existingOrder.commission && existingOrder.commission.length > 0) {
          await queryRunner.manager.delete(CommissionTransaction, { commissionId: existingOrder.commission[0].id });
          await queryRunner.manager.delete(Commission, { id: existingOrder.commission[0].id });
        }

        // Create new commission
        const newCommission = await queryRunner.manager.save(Commission, {
          orderId: id,
          salesPartnerId: commission.salesPartnerId,
          totalAmount: parseFloat((commission.totalAmount || 0).toString()),
          paidAmount: parseFloat((commission.paidAmount || 0).toString()),
        });

        // Create commission transactions
        if (commission.transactions?.length > 0) {
          for(const tx of commission.transactions)await requirePaymentMethod(queryRunner.manager,tx.paymentMethod);
          const commissionTransactions = commission.transactions.map(transaction =>
            this.commissionTransactionRepository.create({
              commissionId: newCommission.id,
              date: transaction.date ? new Date(transaction.date) : new Date(),
              amount: parseFloat((transaction.amount || 0).toString()),
              percentage: parseFloat((transaction.percentage || 0).toString()),
              paymentMethod: transaction.paymentMethod,
              reference: transaction.reference,
              status: transaction.status,
              description: transaction.description,
            })
          );

          await queryRunner.manager.save(CommissionTransaction, commissionTransactions);
        }
      }

      await queryRunner.commitTransaction();

      // Return the updated order with all relations
      return await this.orderRepository.findOne({
        where: { id },
        relations: [
          'customer',
          'orderItems',
          'orderItems.components',
          'orderItems.components.item',
          'orderItems.components.uom',
          'orderItems.pricing',
          'paymentTerm',
          'paymentTerm.transactions',
          'commission',
          'commission.transactions',
          'commission.salesPartner',
          'salesPartner'
        ],
      });

    } catch (error) {
      if(queryRunner.isTransactionActive)await queryRunner.rollbackTransaction();
 if(error instanceof ForbiddenException||error instanceof ConflictException||error instanceof BadRequestException)throw error;
      
      if (error.code === 'ER_DUP_ENTRY') {
        throw new ConflictException('Database constraint violation occurred. Please check your data.');
      }
      
      console.error('Error updating order:', error);
      throw new BadRequestException('Failed to update order');
    } finally {
      await queryRunner.release();
    }
  }

  async remove(id: string) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction('READ COMMITTED');

    try {
      const order = await this.orderRepository.findOne({ 
        where: { id },
        relations: ['orderItems', 'orderItems.components', 'paymentTerm', 'paymentTerm.transactions', 'commission', 'commission.transactions']
      });
      
      if (!order) {
        throw new NotFoundException(`Order with ID ${id} not found`);
      }

      if(order.adminApproval||order.commission?.some(c=>c.transactions?.some(t=>t.status?.toLowerCase()==='paid'))||order.paymentTerm?.some(t=>t.transactions?.length))throw new ConflictException('Approved or paid orders cannot be deleted');
      // Check if all order items have "received" status
      if (order.orderItems && order.orderItems.length > 0) {
        const nonReceivedItems = order.orderItems.filter(item => item.status !== 'Received');
        if (nonReceivedItems.length > 0) {
          throw new ConflictException(
            `Cannot delete order. Order items with IDs [${nonReceivedItems.map(item => item.id).join(', ')}] are not in "received" status. Order is still in process.`
          );
        }
      }

      // Delete related entities in the correct order
      
      // 1. Delete commission transactions first
      if (order.commission && order.commission.length > 0) {
        for (const commission of order.commission) {
          if (commission.transactions && commission.transactions.length > 0) {
            await queryRunner.manager.delete(CommissionTransaction, { commissionId: commission.id });
          }
        }
      }

      // 2. Delete commissions
      if (order.commission && order.commission.length > 0) {
        await queryRunner.manager.delete(Commission, { orderId: id });
      }

      // 3. Delete payment transactions first
      if (order.paymentTerm && order.paymentTerm.length > 0) {
        for (const paymentTerm of order.paymentTerm) {
          if (paymentTerm.transactions && paymentTerm.transactions.length > 0) {
            await queryRunner.manager.delete(PaymentTransaction, { paymentTermId: paymentTerm.id });
          }
        }
      }

      // 4. Delete payment terms
      if (order.paymentTerm && order.paymentTerm.length > 0) {
        await queryRunner.manager.delete(PaymentTerm, { orderId: id });
      }

      // 5. Delete order items
      if (order.orderItems && order.orderItems.length > 0) {
        await queryRunner.manager.delete(OrderItems, { orderId: id });
      }

      // 6. Finally delete the order
      await queryRunner.manager.delete(Order, { id: id });

      await queryRunner.commitTransaction();

      return { message: `Order with ID ${id} has been successfully deleted` };

    } catch (error) {
      if(queryRunner.isTransactionActive)await queryRunner.rollbackTransaction();
 if(error instanceof ForbiddenException||error instanceof ConflictException||error instanceof BadRequestException)throw error;
      console.error('Error deleting order:', error);
      
      if (error instanceof NotFoundException) {
        throw error;
      }
      
      throw new Error('An unexpected error occurred while deleting the order.');
    } finally {
      await queryRunner.release();
    }
  }

  getPaymentTermStatus(remainingAmount: number, grandTotal: number) {
    if (remainingAmount > 0 && remainingAmount < grandTotal) {
      return 'Partially Paid';
    } else if (remainingAmount === 0) {
      return 'Fully Paid';
    } else if (remainingAmount === grandTotal) {
      return 'Not Paid';
    } else {
      return 'Not Paid'; // Default case
    }
  }

  // Calculate unit price for constant items (with width and height) - matches frontend calculateUnitPrice
  private async calculateUnitPriceForConstantItems(
    itemId: string,
    serviceId: string,
    uomId: string,
    width: number,
    height: number,
    quantity: number
  ): Promise<{ unitPrice: number; unit: number; baseUomId: string }> {
    // Get item with unit category and UOMs
    const item = await this.itemRepository.findOne({
      where: { id: itemId },
      relations: ['unitCategory', 'unitCategory.uoms']
    });

    if (!item || !item.unitCategory) {
      throw new BadRequestException(`Item or unit category not found for item ${itemId}`);
    }

    // Find the selected UOM
    const foundUom = item.unitCategory.uoms.find(uom => uom.id === uomId);
    if (!foundUom) {
      throw new BadRequestException(`UOM ${uomId} not found for item ${itemId}`);
    }

    // Get pricing - check for both regular service and non-stock service
    let pricing = await this.pricingRepository.findOne({
      where: { itemId, serviceId, isNonStockService: false }
    });

    if (!pricing) {
      // Try to find non-stock service pricing using nonStockServiceId
      pricing = await this.pricingRepository.findOne({
        where: { itemId, nonStockServiceId: serviceId, isNonStockService: true }
      });
    }

    if (!pricing || pricing.sellingPrice <= 0) {
      throw new BadRequestException(`Pricing not found or invalid for item ${itemId} and service ${serviceId}`);
    }

    // Check if unit category is constant and has width/height
    if (!item.unitCategory.constant || !width || !height) {
      throw new BadRequestException(`Item ${itemId} is not a constant unit category or missing width/height`);
    }

    // Find base unit
    const baseUnit = item.unitCategory.uoms.find(unit => unit.baseUnit === true);
    if (!baseUnit) {
      throw new BadRequestException(`Base unit not found for item ${itemId}`);
    }

    // Calculate converted dimensions
    const convertedWidth = width * foundUom.conversionRate;
    const convertedHeight = height * foundUom.conversionRate;
    
    // Calculate unit (matches frontend: convertedWidth * convertedHeight * quantity)
    const unit = convertedWidth * convertedHeight * quantity;
    
    // Calculate combination (matches frontend: convertedWidth * convertedHeight * quantity * servicePrice)
    const combination = unit * pricing.sellingPrice;
    
    // Calculate divider (matches frontend: pricing.width * pricing.height)
    const divider = (pricing.width || 0) * (pricing.height || 0);
    
    if (divider === 0) {
      throw new BadRequestException(`Invalid pricing dimensions for item ${itemId}`);
    }

    // Calculate unit price (matches frontend: combination / divider)
    const unitPrice = combination / divider;

    return {
      unitPrice,
      unit,
      baseUomId: baseUnit.id
    };
  }

  // Calculate unit price for non-constant items (without width and height) - matches frontend calculateUnitPriceForNonAreaItems
  private async calculateUnitPriceForNonConstantItems(
    itemId: string,
    serviceId: string,
    uomId: string,
    quantity: number
  ): Promise<{ unitPrice: number; unit: number; baseUomId: string }> {
    // Get item with unit category and UOMs
    const item = await this.itemRepository.findOne({
      where: { id: itemId },
      relations: ['unitCategory', 'unitCategory.uoms']
    });

    if (!item || !item.unitCategory) {
      throw new BadRequestException(`Item or unit category not found for item ${itemId}`);
    }

    // Find the selected UOM
    const foundUom = item.unitCategory.uoms.find(uom => uom.id === uomId);
    if (!foundUom) {
      throw new BadRequestException(`UOM ${uomId} not found for item ${itemId}`);
    }

    // Get pricing - check for both regular service and non-stock service
    let pricing = await this.pricingRepository.findOne({
      where: { itemId, serviceId, isNonStockService: false }
    });

    if (!pricing) {
      // Try to find non-stock service pricing using nonStockServiceId
      pricing = await this.pricingRepository.findOne({
        where: { itemId, nonStockServiceId: serviceId, isNonStockService: true }
      });
    }

    if (!pricing || pricing.sellingPrice <= 0) {
      throw new BadRequestException(`Pricing not found or invalid for item ${itemId} and service ${serviceId}`);
    }

    // Check if unit category is NOT constant
    if (item.unitCategory.constant) {
      throw new BadRequestException(`Item ${itemId} is a constant unit category but should be non-constant`);
    }

    // Find base unit
    const baseUnit = item.unitCategory.uoms.find(unit => unit.baseUnit === true);
    if (!baseUnit) {
      throw new BadRequestException(`Base unit not found for item ${itemId}`);
    }

    // Calculate converted quantity (matches frontend: quantity * conversionRate)
    const convertedQuantity = quantity * foundUom.conversionRate;
    
    // Calculate unit (matches frontend: convertedQuantity)
    const unit = convertedQuantity;
    
    // Calculate unit price (matches frontend: convertedQuantity * sellingPrice)
    const unitPrice = convertedQuantity * pricing.sellingPrice;

    return {
      unitPrice,
      unit,
      baseUomId: baseUnit.id
    };
  }

  // Calculate total cost for an order item
  private async calculateTotalCost(
    itemId: string,
    serviceId: string,
    uomId: string,
    width: number | null,
    height: number | null,
    quantity: number,
    isNonStockService: boolean = false
  ): Promise<{ totalCost: number; unit: number; baseUomId: string }> {
    // Get item to check if it's constant or not
    const item = await this.itemRepository.findOne({
      where: { id: itemId },
      relations: ['unitCategory']
    });

    if (!item || !item.unitCategory) {
      throw new BadRequestException(`Item or unit category not found for item ${itemId}`);
    }

    // Get pricing based on whether it's a non-stock service or regular service
    let pricing;
    if (isNonStockService) {
      // For non-stock services, look for pricing with nonStockServiceId
      if (!serviceId) {
        // Return default values if no service ID is provided
        return { totalCost: 0, unit: 0, baseUomId: uomId };
      }
      pricing = await this.pricingRepository.findOne({
        where: { itemId, nonStockServiceId: serviceId, isNonStockService: true }
      });
    } else {
      // For regular services, look for pricing with serviceId
      if (!serviceId) {
        // Return default values if no service ID is provided
        return { totalCost: 0, unit: 0, baseUomId: uomId };
      }
      pricing = await this.pricingRepository.findOne({
        where: { itemId, serviceId, isNonStockService: false }
      });
    }

    if (!pricing) {
      // Return default values if no pricing is found
      return { totalCost: 0, unit: 0, baseUomId: uomId };
    }

    let unit: number;
    let baseUomId: string;
    let totalCost: number;

    if (item.unitCategory.constant && width && height) {
      // Use constant item calculation
      const result = await this.calculateUnitPriceForConstantItems(itemId, serviceId, uomId, width, height, quantity);
      unit = result.unit;
      baseUomId = result.baseUomId;
      const divider = (pricing.width || 0) * (pricing.height || 0);

      if (divider === 0) {
        throw new BadRequestException(`Invalid pricing dimensions for item ${itemId}`);
      }

      totalCost = (unit * (pricing.costPrice || 0)) / divider;
    } else {
      // Use non-constant item calculation
      const result = await this.calculateUnitPriceForNonConstantItems(itemId, serviceId, uomId, quantity);
      unit = result.unit;
      baseUomId = result.baseUomId;
      totalCost = unit * (pricing.costPrice || 0);
    }

    return { totalCost, unit, baseUomId };
  }

  // Calculate sales for an order item
  private async calculateSales(
    itemId: string,
    serviceId: string,
    uomId: string,
    width: number | null,
    height: number | null,
    quantity: number
  ): Promise<{ sales: number; unit: number; baseUomId: string }> {
    // Get item to check if it's constant or not
    const item = await this.itemRepository.findOne({
      where: { id: itemId },
      relations: ['unitCategory']
    });

    if (!item || !item.unitCategory) {
      throw new BadRequestException(`Item or unit category not found for item ${itemId}`);
    }

    let unit: number;
    let baseUomId: string;
    let sales: number;

    if (item.unitCategory.constant && width && height) {
      // Use constant item calculation
      const result = await this.calculateUnitPriceForConstantItems(itemId, serviceId, uomId, width, height, quantity);
      unit = result.unit;
      baseUomId = result.baseUomId;
      sales = result.unitPrice;
    } else {
      // Use non-constant item calculation
      const result = await this.calculateUnitPriceForNonConstantItems(itemId, serviceId, uomId, quantity);
      unit = result.unit;
      baseUomId = result.baseUomId;
      sales = result.unitPrice;
    }

    return { sales, unit, baseUomId };
  }

  // Legacy single-day profit paths must not invent recurring overhead.
  private async getTotalDailyFixedCost(): Promise<number> {
    return 0;
  }

  // Sum only manually recorded expenses inside the requested period.
  private async getTotalDailyFixedCostForDateRange(
    startDate: Date,
    endDate: Date,
  ): Promise<number> {
    const startKey = new Date(startDate).toISOString().slice(0, 10);
    const endKey = new Date(endDate).toISOString().slice(0, 10);

    const result = await this.fixedCostRepository
      .createQueryBuilder('expense')
      .select('COALESCE(SUM(expense.amount), 0)', 'total')
      .where('expense.expenseDate BETWEEN :startDate AND :endDate', {
        startDate: startKey,
        endDate: endKey,
      })
      .getRawOne<{ total: string | number }>();

    return Number(result?.total || 0);
  }


  // Calculate profit for entire order
  async calculateOrderProfit(orderId: string): Promise<{
    totalSales: number;
    totalCost: number;
    totalCommission: number;
    totalDailyFixedCost: number;
    totalProfit: number;
    orderItemsProfit: Array<{
      orderItemId: string;
      sales: number;
      totalCost: number;
      commission: number;
      profit: number;
    }>;
  }> {
    const order = await this.orderRepository.findOne({
      where: { id: orderId },
      relations: [
        'orderItems',
        'orderItems.components',
        'orderItems.components.item',
        'orderItems.components.uom',
        'commission',
        'commission.transactions'
      ]
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const totalDailyFixedCost = await this.getTotalDailyFixedCost();
    let totalSales = 0;
    let totalCost = 0;
    let totalCommission = 0;
    const orderItemsProfit = [];

    for (const orderItem of order.orderItems) {
      const { sales, commissionAmount } = allocatedSale(order, orderItem);
        const cost = lineCost(orderItem);
      const profit = sales - cost - commissionAmount - totalDailyFixedCost / order.orderItems.length;

      totalSales += sales;
      totalCost += cost;
      totalCommission += commissionAmount;

      orderItemsProfit.push({
        orderItemId: orderItem.id,
        sales,
        totalCost: cost,
        commission: commissionAmount,
        profit
      });
    }

    const totalProfit = totalSales - totalCost - totalCommission - totalDailyFixedCost;

    return {
      totalSales,
      totalCost,
      totalCommission,
      totalDailyFixedCost,
      totalProfit: totalProfit,
      orderItemsProfit
    };
  }

  // Calculate profit for filtered orders with date range
  async calculateFilteredOrdersProfit(
    startDate?: string,
    endDate?: string,
    search?: string,
    item1?: string,
    item2?: string,
    item3?: string
  ): Promise<{
    totalSales: number;
    totalCost: number;
    totalCommission: number;
    totalDailyFixedCost: number;
    totalProfit: number;
    numberOfDays: number;
    ordersCount: number;
    profitBreakdown: {
      totalSales: number;
      totalCost: number;
      totalCommission: number;
      totalFixedCost: number;
      netProfit: number;
    };
    orderItemsProfit: Array<{
      orderItemId: string;
      orderId: string;
      itemName?: string;
      serviceName?: string;
      sales: number;
      totalCost: number;
      commission: number;
      fixedCostAllocation: number;
      profit: number;
      profitBreakdown: {
        sales: number;
        cost: number;
        commission: number;
        fixedCost: number;
        netProfit: number;
      };
    }>;
  }> {
    // Build the same query as findAll method
    const queryBuilder = this.orderRepository
      .createQueryBuilder('order')
      .leftJoinAndSelect('order.customer', 'customer')
      .leftJoinAndSelect('order.orderItems', 'orderItems')
      .leftJoinAndSelect('orderItems.item', 'orderItemsItem')
      .leftJoinAndSelect('orderItems.pricing', 'orderItemsPricing')
      .leftJoinAndSelect('order.paymentTerm', 'paymentTerm')
      .leftJoinAndSelect('paymentTerm.transactions', 'paymentTransactions')
      .leftJoinAndSelect('order.commission', 'commission')
      .leftJoinAndSelect('commission.transactions', 'commissionTransactions')
      .leftJoinAndSelect('order.salesPartner', 'salesPartner');

    // Handle search filter
    if (search) {
      queryBuilder.where(
        '(order.id LIKE :search OR order.series LIKE :search OR customer.fullName LIKE :search OR customer.phone LIKE :search OR orderItems.description LIKE :search OR paymentTransactions.reference LIKE :search OR commissionTransactions.reference LIKE :search OR salesPartner.fullName LIKE :search)',
        { search: `%${search}%` }
      );
    }

    // Handle date range filter
    if (startDate && endDate) {
      queryBuilder.andWhere('order.orderDate BETWEEN :startDate AND :endDate', {
        startDate: new Date(startDate),
        endDate: new Date(endDate),
      });
    }

    // Collect the provided item names into an array
    const orderItemNames = [item1, item2, item3].filter(Boolean);

    // Handle order item names filter
    if (orderItemNames.length > 0) {
      const itemConditions = orderItemNames.map((name, index) => 
        `orderItemsItem.name LIKE :item${index}`
      ).join(' OR ');
      
      queryBuilder.andWhere(`(${itemConditions})`);
      
      orderItemNames.forEach((name, index) => {
        queryBuilder.setParameter(`item${index}`, `%${name}%`);
      });
    }

    queryBuilder.andWhere('order.adminApproval = true').andWhere('order.status NOT IN (:...excluded)', { excluded: ['Cancelled','Canceled','Void','Rejected'] });
    const orders = await queryBuilder.getMany();

    // Calculate total daily fixed cost for the date range
    let totalDailyFixedCost = 0;
    let numberOfDays = 0;

    if (startDate && endDate) {
      totalDailyFixedCost = await this.getTotalDailyFixedCostForDateRange(
        new Date(startDate),
        new Date(endDate)
      );
      
      // Calculate number of days
      const start = new Date(startDate);
      const end = new Date(endDate);
      const timeDiff = end.getTime() - start.getTime();
      numberOfDays = Math.ceil(timeDiff / (1000 * 3600 * 24)) + 1;
    } else {
      // If no date range, use single day
      totalDailyFixedCost = await this.getTotalDailyFixedCost();
      numberOfDays = 1;
    }

    let totalSales = 0;
    let totalCost = 0;
    let totalCommission = 0;
    const orderItemsProfit = [];

    // Process each order
    for (const order of orders) {
      for (const orderItem of order.orderItems) {
        const { sales, commissionAmount } = allocatedSale(order, orderItem);
        const cost = lineCost(orderItem);
        
        // Calculate profit per order item (without fixed cost since we'll distribute it)
        const itemProfit = sales - cost - commissionAmount;

        totalSales += sales;
        totalCost += cost;
        totalCommission += commissionAmount;

        orderItemsProfit.push({
          orderItemId: orderItem.id,
          orderId: order.id,
          itemName: orderItem.item?.name,
          serviceName: orderItem.service?.name,
          sales,
          totalCost: cost,
          commission: commissionAmount,
          fixedCostAllocation: 0, // Will be calculated later
          profit: itemProfit,
          profitBreakdown: {
            sales,
            cost,
            commission: commissionAmount,
            fixedCost: 0, // Will be calculated later
            netProfit: itemProfit
          }
        });
      }
    }

    // Distribute the total daily fixed cost proportionally among all order items
    if (orderItemsProfit.length > 0) {
      const totalProfitBeforeFixedCost = orderItemsProfit.reduce((sum, item) => sum + Math.max(0, item.sales - item.totalCost - item.commission), 0);
      
      if (totalProfitBeforeFixedCost > 0) {
        const fixedCostPerProfitUnit = totalDailyFixedCost / totalProfitBeforeFixedCost;

        // Apply fixed cost to each order item proportionally
        orderItemsProfit.forEach(item => {
          const itemProfitBeforeFixedCost = item.sales - item.totalCost - item.commission;
          const fixedCostForItem = itemProfitBeforeFixedCost > 0 ? 
            itemProfitBeforeFixedCost * fixedCostPerProfitUnit : 0;
          
          item.fixedCostAllocation = fixedCostForItem;
          item.profit = itemProfitBeforeFixedCost - fixedCostForItem;
          item.profitBreakdown.fixedCost = fixedCostForItem;
          item.profitBreakdown.netProfit = item.profit;
        });
      } else {
        // If no profit before fixed cost, distribute fixed cost equally among all items
        const fixedCostPerItem = totalDailyFixedCost / orderItemsProfit.length;
        orderItemsProfit.forEach(item => {
          item.fixedCostAllocation = fixedCostPerItem;
          item.profit = item.sales - item.totalCost - item.commission - fixedCostPerItem;
          item.profitBreakdown.fixedCost = fixedCostPerItem;
          item.profitBreakdown.netProfit = item.profit;
        });
      }
    }

    const totalProfit = totalSales - totalCost - totalCommission - totalDailyFixedCost;

    return {
      totalSales,
      totalCost,
      totalCommission,
      totalDailyFixedCost,
      totalProfit: totalProfit,
      numberOfDays,
      ordersCount: orders.length,
      profitBreakdown: {
        totalSales,
        totalCost,
        totalCommission,
        totalFixedCost: totalDailyFixedCost,
        netProfit: totalProfit
      },
      orderItemsProfit
    };
  }

  // Generate company report in Excel format
  async generateCompanyReport(
    skip: number = 0,
    take: number = 10,
    startDate?: string,
    endDate?: string,
    search?: string,
    item1?: string,
    item2?: string,
    item3?: string
  ): Promise<{
    reportData: Array<{
      date: string;
      customerName: string;
      unit: number; // width * height
      quantity: number;
      metersquare: number; // width * height * quantity
      costPrice: number;
      totalCost: number; // metersquare * costPrice
      sellingPrice: number;
      sales: number; // metersquare * sellingPrice
      commission: number;
      dailyFixedCost: number;
      dailyFixedCostPerDay: number; // Total daily fixed cost for the entire day
      profit: number;
      orderId: string;
      itemName: string;
      serviceName: string;
      uom: {
        id: string;
        name: string;
        abbreviation: string;
        conversionRate: number;
      };
      baseUom: {
        id: string;
        name: string;
        abbreviation: string;
        conversionRate: number;
      };
    }>;
    totals: {
      totalQuantity: number;
      totalMetersquare: number;
      totalCost: number;
      totalSales: number;
      totalCommission: number;
      totalDailyFixedCost: number;
      totalProfit: number;
      numberOfDays: number;
      ordersCount: number;
      constantDailyFixedCost: number;
    };
    pagination: {
      page: number;
      limit: number;
      totalItems: number;
      totalPages: number;
      hasNextPage: boolean;
      hasPreviousPage: boolean;
    };
  }> {
    // Build the same query as findAll method
    const queryBuilder = this.orderRepository
      .createQueryBuilder('order')
      .leftJoinAndSelect('order.customer', 'customer')
      .leftJoinAndSelect('order.orderItems', 'orderItems')
      .leftJoinAndSelect('orderItems.item', 'orderItemsItem')
      .leftJoinAndSelect('orderItems.service', 'orderItemsService')
      .leftJoinAndSelect('orderItems.components', 'orderItemsComponents')
      .leftJoinAndSelect('orderItemsComponents.item', 'orderItemsComponentItem')
      .leftJoinAndSelect('orderItemsComponents.uom', 'orderItemsComponentUom')
      .leftJoinAndSelect('orderItems.pricing', 'orderItemsPricing')
      .leftJoinAndSelect('orderItems.uom', 'orderItemsUom')
      .leftJoinAndSelect('orderItems.baseUom', 'orderItemsBaseUom')
      .leftJoinAndSelect('order.paymentTerm', 'paymentTerm')
      .leftJoinAndSelect('paymentTerm.transactions', 'paymentTransactions')
      .leftJoinAndSelect('order.commission', 'commission')
      .leftJoinAndSelect('commission.transactions', 'commissionTransactions')
      .leftJoinAndSelect('order.salesPartner', 'salesPartner');

    // Handle search filter
    if (search) {
      queryBuilder.where(
        '(order.id LIKE :search OR order.series LIKE :search OR customer.fullName LIKE :search OR customer.phone LIKE :search OR orderItems.description LIKE :search OR paymentTransactions.reference LIKE :search OR commissionTransactions.reference LIKE :search OR salesPartner.fullName LIKE :search)',
        { search: `%${search}%` }
      );
    }

    // Handle date range filter
    if (startDate && endDate) {
      queryBuilder.andWhere('order.orderDate BETWEEN :startDate AND :endDate', {
        startDate: new Date(startDate),
        endDate: new Date(endDate),
      });
    }

    // Collect the provided item names into an array
    const orderItemNames = [item1, item2, item3].filter(Boolean);

    // Handle order item names filter
    if (orderItemNames.length > 0) {
      const itemConditions = orderItemNames.map((name, index) => 
        `orderItemsItem.name LIKE :item${index}`
      ).join(' OR ');
      
      queryBuilder.andWhere(`(${itemConditions})`);
      
      orderItemNames.forEach((name, index) => {
        queryBuilder.setParameter(`item${index}`, `%${name}%`);
      });
    }

    queryBuilder.andWhere('order.adminApproval = true').andWhere('order.status NOT IN (:...excluded)', { excluded: ['Cancelled','Canceled','Void','Rejected'] });
    const orders = await queryBuilder.getMany();


    
    // Calculate number of days in the date range
    let numberOfDays = 1;
    if (startDate && endDate) {
      const start = new Date(startDate);
      const end = new Date(endDate);
      const timeDiff = end.getTime() - start.getTime();
      numberOfDays = Math.ceil(timeDiff / (1000 * 3600 * 24)) + 1; // +1 to include both start and end dates
    }
    
    const totalFixedCostForPeriod = startDate && endDate
      ? await this.getTotalDailyFixedCostForDateRange(new Date(startDate), new Date(endDate))
      : 0;
    const dailyFixedCost = numberOfDays > 0 ? totalFixedCostForPeriod / numberOfDays : 0;
    
    // Remove grouping by date. Just process all orders in descending order by orderDate.
    const allReportData = [];
    let totalQuantity = 0;
    let totalMetersquare = 0;
    let totalCost = 0;
    let totalSales = 0;
    let totalCommission = 0;

    // Process each order and its items (orders are already sorted by orderDate DESC)
    for (const order of orders) {
      for (const orderItem of order.orderItems) {
        const quantity = Number(orderItem.quantity);
        const area = Number(orderItem.width) * Number(orderItem.height);
        const metersquare = area > 0 ? Number(orderItem.unit) || area * quantity : 0;
        const unit = metersquare && quantity ? metersquare / quantity : 0;
        const basis = metersquare || quantity || 1;
        const totalCostForItem = lineCost(orderItem);
        const { sales: salesForItem, commissionAmount } = allocatedSale(order, orderItem);
        
        // Profit before fixed costs (no allocation)
        const profitBeforeFixedCost = salesForItem - totalCostForItem - commissionAmount;

        allReportData.push({
          date: order.orderDate.toISOString().split('T')[0],
          customerName: order.customer?.fullName || 'Unknown',
          unit: unit,
          quantity: orderItem.quantity,
          metersquare: metersquare,
          costPrice: totalCostForItem / basis,
          totalCost: totalCostForItem,
          sellingPrice: salesForItem / basis,
          sales: salesForItem,
          commission: commissionAmount,
          dailyFixedCost: 0, // No allocation per item
          dailyFixedCostPerDay: dailyFixedCost, // Daily fixed cost per day
          profit: profitBeforeFixedCost, // Profit before fixed costs
          orderId: order.id,
          itemName: orderItem.item?.name || 'Unknown',
          serviceName: orderItem.service?.name || 'Unknown',
          uom: {
            id: orderItem.uom?.id || '',
            name: orderItem.uom?.name || 'Unknown',
            abbreviation: orderItem.uom?.abbreviation || '',
            conversionRate: orderItem.uom?.conversionRate || 0
          },
          baseUom: {
            id: orderItem.baseUom?.id || '',
            name: orderItem.baseUom?.name || 'Unknown',
            abbreviation: orderItem.baseUom?.abbreviation || '',
            conversionRate: orderItem.baseUom?.conversionRate || 0
          }
        });

        totalQuantity += orderItem.quantity;
        totalMetersquare += metersquare;
        totalCost += totalCostForItem;
        totalSales += salesForItem;
        totalCommission += commissionAmount;
      }
      // Don't add daily fixed cost per order - it should be calculated for the entire period
    }

    // Sort allReportData by date DESC to ensure correct order
    allReportData.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    // Apply pagination
    const totalItems = allReportData.length;
    const page = Math.floor(skip / take) + 1;
    const totalPages = Math.ceil(totalItems / take);
    const reportData = allReportData.slice(skip, skip + take);

    const totals = {
      totalQuantity,
      totalMetersquare,
      totalCost,
      totalSales,
      totalCommission,
      totalDailyFixedCost: totalFixedCostForPeriod, // Use total fixed cost for the entire period
      totalProfit: totalSales - totalCost - totalCommission - totalFixedCostForPeriod,
      numberOfDays,
      constantDailyFixedCost: dailyFixedCost,
      ordersCount: reportData.length
    };

    const pagination = {
      page,
      limit: take,
      totalItems,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1
    };

    return {
      reportData,
      totals,
      pagination
    };
  }
}
