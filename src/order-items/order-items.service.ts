import { convertStock } from '../stock-conversion';
import { consumption, roundUnits } from '../stock-units';
import {awaitingPickup,READY_FOR_DELIVERY,authorizedQuantity,productionStatuses,Staff,record,allowPerm,requireRelease} from '../orders/handoff';
import {EntityManager, QueryRunner} from 'typeorm';
import {User} from '../entities/user.entity';
import {Customer} from '../entities/customer.entity';

import { ForbiddenException, ConflictException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { CreateOrderItemDto } from './dto/create-order-item.dto';
import { UpdateOrderItemDto } from './dto/update-order-item.dto';
import { OrderItems } from 'src/entities/order-item.entity';
import { Order } from 'src/entities/order.entity';
import { OperatorStock } from 'src/entities/operator-stock.entity';
import { PaymentTerm } from 'src/entities/payment-term.entity';
import { OrderItemComponent } from 'src/entities/order-item-component.entity';
import { CreateOrderItemComponentDto } from './dto/create-order-item-component.dto';
import { RecordProductionDto } from './dto/record-production.dto';
import { RecordPrintDto } from './dto/record-print.dto';
import { RecordStepQuantityDto } from './dto/record-step-quantity.dto';
import { BomService } from 'src/bom/bom.service';
import { OrderItemEvent, OrderItemEventType } from 'src/entities/order-item-event.entity';
import { canDeliver } from 'src/common/credit-term.util';
import { RbacService } from '../rbac/rbac.service';

@Injectable()
export class OrderItemsService {
  constructor(
    @InjectRepository(OrderItems)
    private readonly orderItemsRepository: Repository<OrderItems>,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(OperatorStock)
    private readonly operatorStockRepository: Repository<OperatorStock>,
    @InjectRepository(PaymentTerm)
    private readonly paymentTermRepository: Repository<PaymentTerm>,
    @InjectRepository(OrderItemComponent)
    private readonly orderItemComponentRepository: Repository<OrderItemComponent>,
    @InjectRepository(OrderItemEvent)
    private readonly orderItemEventRepository: Repository<OrderItemEvent>,
    private readonly dataSource: DataSource,
    private readonly bomService: BomService,
    private readonly rbacService: RbacService,
  ) {}

  private async withPermissions(user: Staff): Promise<Staff> {
    if (user.permissions?.length) return user;
    return {
      ...user,
      permissions: await this.rbacService.getPermissionCodesForUser(user.id),
    };
  }

  private clampNonNegativeFloat(value: any): number {
    const n = parseFloat((value ?? 0).toString());
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  private computeLineStatus(orderItem: OrderItems): string {
    const orderedQty = this.clampNonNegativeFloat(orderItem.quantity);
    const delivered = this.clampNonNegativeFloat((orderItem as any).quantityDelivered);
    const qc = this.clampNonNegativeFloat((orderItem as any).quantityQualityControlled);
    const produced = this.clampNonNegativeFloat(orderItem.quantityProduced);

    if (orderedQty <= 0) return orderItem.status;

    if (delivered >= orderedQty - 1e-9) return 'Delivered';
    if (delivered > 0) return 'Until Delivery';

    if (qc >= orderedQty - 1e-9) return 'Completed';
    if (qc > 0) return 'Quality Control';

    // Printing == Production (same step)
    if (produced >= orderedQty - 1e-9) return 'Printed';
    if (produced > 0) return 'Production';
    return orderItem.status || 'Received';
  }

  private async appendEvent(
    runner: QueryRunner, user: Staff, orderItemId: string,
    type: OrderItemEventType, quantity: number, note?: string,
  ) {
    const event = this.orderItemEventRepository.create({
      orderItemId, type, quantity, actorId:user.id, note:note??null, createdAt:new Date()
    });
    const m=runner.manager;
    if(type==='DELIVERY'){
      const line=await m.findOneOrFail(OrderItems,{where:{id:orderItemId},relations:['order','item','service','nonStockService','uom']});
      const customer=await m.findOneByOrFail(Customer,{id:line.order.customerId});
      const actor=await m.findOneByOrFail(User,{id:user.id});
      event.deliveryNote={
        series:line.order.series, customer:customer.company||customer.fullName,
        contact:customer.fullName,phone:customer.phone,
        issuedBy:[actor.first_name,actor.last_name].filter(Boolean).join(' ')||actor.email,
        item:line.item?.name||'',service:line.service?.name||line.nonStockService?.name||'',
        description:line.description||'',unit:line.uom?.abbreviation||'',
        ordered:line.quantity,remaining:roundUnits(Math.max(0,line.quantity-Number(line.quantityDelivered)-quantity))
      };
    }else if(type==='PRODUCTION'||type==='PRINT'){
      const line=await m.findOneOrFail(OrderItems,{where:{id:orderItemId},relations:['item','item.machine']});
      event.machineName=line.item?.machine?.name;
    }
    return m.save(event);
  }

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

  async create(createOrderItemDto: CreateOrderItemDto) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Create the order item
      const { orderItemNotes, components: explicitComponents, ...orderItemData } = createOrderItemDto;
      void orderItemNotes;
      const orderItemDataToSave: Partial<OrderItems> = orderItemData;
      if(!orderItemData.isNonStockService && !orderItemData.nonStockServiceId){
        Object.assign(orderItemDataToSave,await convertStock(queryRunner.manager,createOrderItemDto,createOrderItemDto));
      }

      const componentDtos =
        explicitComponents !== undefined
          ? explicitComponents
          : await this.bomService.toOrderItemComponents(
              createOrderItemDto.itemId,
              parseFloat((createOrderItemDto.quantity || 0).toString()),
            );

      const componentsTotalCost = this.calculateComponentsTotalCost(componentDtos);
      if (componentsTotalCost > 0) {
        orderItemDataToSave.totalCost = componentsTotalCost;
      }

      const orderItem = this.orderItemsRepository.create(orderItemDataToSave);
      const createdOrderItem = await queryRunner.manager.save(OrderItems, orderItem);
      const components = this.buildOrderItemComponents(createdOrderItem.id, componentDtos);

      if (components.length > 0) {
        await queryRunner.manager.save(OrderItemComponent, components);
      }

      // Update order status based on all order items
      await this.updateOrderStatus(createOrderItemDto.orderId, queryRunner);

      await queryRunner.commitTransaction();
      return createdOrderItem;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      console.error('Error creating order item:', error);

      if (error.code === 'ER_DUP_ENTRY') {
        throw new ConflictException('Unique constraint failed. Please check your data.');
      }

      throw new Error(`An unexpected error occurred: ${error.message}`);
    } finally {
      await queryRunner.release();
    }
  }

  async findAll(orderId: string,user:Staff) {
    const lines=await this.orderItemsRepository.find({
      where: { orderId },
      relations: [
        'order',
        'uom',
        'pricing',
        'item',
        'service',
        'components',
        'components.item',
        'components.uom',
        'orderItemNotes',
        'orderItemNotes.user',
        'events'
      ]
    });
    if(!['OPERATOR','GRAPHIC_DESIGNER'].includes(user.roles))return lines;
    const released=!!lines[0]?.order?.handoff?.released;
    if(!released)return [];
    // Designers may view the job after submit (read-only); actions stay limited to Received/Rejected in UI + authorize.
    if(user.roles==='GRAPHIC_DESIGNER'){
      return lines.map(l=>({...l,order:{id:l.order.id,series:l.order.series},pricing:undefined,price:undefined,totalAmount:undefined}));
    }
    const machines=await this.dataSource.query('SELECT machineId FROM user_machine WHERE userId=?',[user.id]);
    return lines.filter(l=>machines.some(m=>m.machineId===l.item?.machineId)&&(productionStatuses.includes(l.status)||l.status==='Completed')).map(l=>({...l,order:{id:l.order.id,series:l.order.series},pricing:undefined,price:undefined,totalAmount:undefined}));
  }

  async findAllOrderItems(skip: number, take: number, search?: string, startDate?: string, endDate?: string, item?: string, status?: string) {
    const queryBuilder = this.orderItemsRepository
      .createQueryBuilder('orderItems')
      .leftJoinAndSelect('orderItems.order', 'order')
      .leftJoinAndSelect('order.customer', 'customer')
      .leftJoinAndSelect('orderItems.uom', 'uom')
      .leftJoinAndSelect('orderItems.pricing', 'pricing')
      .leftJoinAndSelect('orderItems.item', 'item')
      .leftJoinAndSelect('orderItems.service', 'service')
      .leftJoinAndSelect('orderItems.components', 'components')
      .leftJoinAndSelect('components.item', 'componentItem')
      .leftJoinAndSelect('components.uom', 'componentUom')
      .leftJoinAndSelect('orderItems.orderItemNotes', 'orderItemNotes')
      .leftJoinAndSelect('orderItemNotes.user', 'user')
      .orderBy('orderItems.createdAt', 'DESC')
      .skip(Number(skip))
      .take(Number(take));

    // Search filter
    if (search) {
      queryBuilder.where(
        '(order.series LIKE :search OR customer.fullName LIKE :search OR customer.phone LIKE :search OR customer.email LIKE :search)',
        { search: `%${search}%` }
      );
    }

    // Date range filter
    if (startDate && endDate) {
      queryBuilder.andWhere('order.orderDate BETWEEN :startDate AND :endDate', {
        startDate: new Date(startDate),
        endDate: new Date(endDate),
      });
    }

    // Item filter
    if (item) {
      queryBuilder.andWhere('item.name LIKE :item', { item: `%${item}%` });
    }

    // Status filter
    if (status) {
      queryBuilder.andWhere('orderItems.status = :status', { status });
    }

    const [orderItems, total] = await queryBuilder.getManyAndCount();

    // Calculate total amount sum
    const totalAmountQuery = this.orderItemsRepository
      .createQueryBuilder('orderItems')
      .select('SUM(orderItems.totalAmount)', 'totalAmountSum');

    // Apply the same filters to the sum query
    if (search) {
      totalAmountQuery.leftJoin('orderItems.order', 'order')
        .leftJoin('order.customer', 'customer')
        .where('(order.series LIKE :search OR customer.fullName LIKE :search OR customer.phone LIKE :search OR customer.email LIKE :search)', 
          { search: `%${search}%` });
    }

    if (startDate && endDate) {
      totalAmountQuery.andWhere('order.orderDate BETWEEN :startDate AND :endDate', {
        startDate: new Date(startDate),
        endDate: new Date(endDate),
      });
    }

    if (item) {
      totalAmountQuery.leftJoin('orderItems.item', 'item')
        .andWhere('item.name LIKE :item', { item: `%${item}%` });
    }

    if (status) {
      totalAmountQuery.andWhere('orderItems.status = :status', { status });
    }

    const totalAmountResult = await totalAmountQuery.getRawOne();
    const totalAmountSum = totalAmountResult?.totalAmountSum || 0;

    return {
      orderItems,
      total,
      totalAmountSum,
    };
  }

  async findOne(id: string) {
    return this.orderItemsRepository.findOne({
      where: { id },
      relations: ['order', 'uom', 'pricing', 'item', 'service', 'nonStockService', 'components', 'components.item', 'components.uom', 'orderItemNotes', 'orderItemNotes.user', 'events'],
    });
  }

  /**
   * Production records how many units were completed for this line (e.g. 5 of 50 banners).
   * Stock is reduced by (additionalQuantity / quantity) * unit for stock services.
   * When cumulative production reaches ordered quantity, status becomes Printed.
   */
  async recordProduction(orderItemId: string, dto: RecordProductionDto,user:Staff) {
    const additional = parseFloat(Number(dto.additionalQuantity).toString());
    if (!(additional > 0) || Number.isNaN(additional)) {
      throw new BadRequestException('additionalQuantity must be a positive number');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const action='Production';
      const {order}=await this.authorize(queryRunner.manager,orderItemId,user,action);
      const orderItem = await queryRunner.manager.findOne(OrderItems, {
        where: { id: orderItemId },
        relations: ['item'],
      });

      if (!orderItem) {
        throw new NotFoundException('Order item not found');
      }

      const orderedQty = parseFloat((orderItem.quantity || 0).toString());
      if (orderedQty <= 0) {
        throw new BadRequestException('Order item has invalid quantity');
      }

      const producedSoFar = parseFloat((orderItem.quantityProduced ?? 0).toString());
      const remaining = orderedQty - producedSoFar;
      if (additional > remaining + 1e-9) {
        throw new BadRequestException(
          `Cannot record ${additional} more; only ${remaining} remaining of ${orderedQty} ordered`,
        );
      }

      const newProduced = roundUnits(producedSoFar + additional);
      const unitPortion = consumption(orderItem.unit,orderedQty,producedSoFar,newProduced);

      if (!orderItem.isNonStockService && unitPortion > 0) {
        const operatorStock = await queryRunner.manager.findOne(OperatorStock, {lock:{mode:'pessimistic_write'},
          where: { itemId: orderItem.itemId },
        });

        if (!operatorStock) {
          throw new ConflictException(
            `Please make a request for item ${orderItem.item?.name ?? orderItem.itemId} before recording production`,
          );
        }

        if (operatorStock.quantity < unitPortion) {
          throw new ConflictException(
            `Insufficient stock for item: ${orderItem.item?.name}. Available: ${operatorStock.quantity}, Required: ${unitPortion}`,
          );
        }

        await queryRunner.manager.update(OperatorStock, operatorStock.id, {
          quantity: roundUnits(operatorStock.quantity - unitPortion),
        });
      }

      await this.appendEvent(queryRunner, user, orderItemId, 'PRODUCTION', additional);

      const nextStatus = this.computeLineStatus({
        ...orderItem,
        quantityProduced: newProduced,
      } as OrderItems);

      await queryRunner.manager.update(OrderItems, orderItemId, {
        quantityProduced: newProduced,
        // Keep legacy column in sync (printing == production)
        quantityPrinted: newProduced,
        status: nextStatus,
      });

      record(order,user,action+' / '+orderItemId);await queryRunner.manager.save(order);
      await this.updateOrderStatus(orderItem.orderId,queryRunner);await queryRunner.commitTransaction();

      return this.orderItemsRepository.findOne({
        where: { id: orderItemId },
        relations: ['order', 'item', 'service', 'nonStockService', 'pricing', 'uom', 'components', 'components.item', 'components.uom', 'events'],
      });
    } catch (e) {
      await queryRunner.rollbackTransaction();
      throw e;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Printing step:
   * Printing == Production (same step). This endpoint advances quantityProduced.
   *
   * - ALL: advance to full quantity (print all)
   * - COMPLETED: no-op (already completed == produced)
   * - CUSTOM: advance by an explicit quantity (bounded by remaining)
   */
  async recordPrint(orderItemId: string, dto: RecordPrintDto,user:Staff) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const action='Print';
      const {order}=await this.authorize(queryRunner.manager,orderItemId,user,action);
      const orderItem = await queryRunner.manager.findOne(OrderItems, {
        where: { id: orderItemId },
        relations: ['item'],
      });

      if (!orderItem) {
        throw new NotFoundException('Order item not found');
      }

      const orderedQty = this.clampNonNegativeFloat(orderItem.quantity);
      if (orderedQty <= 0) {
        throw new BadRequestException('Order item has invalid quantity');
      }

      const produced = this.clampNonNegativeFloat(orderItem.quantityProduced);
      const remainingToProduce = Math.max(0, orderedQty - produced);

      let additionalToProduce = 0;
      if (dto.mode === 'ALL') {
        additionalToProduce = remainingToProduce;
      } else if (dto.mode === 'COMPLETED') {
        additionalToProduce = 0;
      } else {
        const requested = this.clampNonNegativeFloat(dto.quantity);
        if (!(requested > 0)) {
          throw new BadRequestException('quantity must be a positive number when mode is CUSTOM');
        }
        additionalToProduce = Math.min(requested, remainingToProduce);
      }

      if (!(additionalToProduce > 0)) {
        throw new BadRequestException('Nothing to record (already fully completed/printed)');
      }

      const newProduced = roundUnits(produced + additionalToProduce);

      // Printing == Production, so this step always behaves like production:
      // deduct stock proportionally (stock services only).
      if (additionalToProduce > 0 && !orderItem.isNonStockService) {
        const unitPortion = consumption(orderItem.unit,orderedQty,produced,newProduced);
        if (unitPortion > 0) {
          const operatorStock = await queryRunner.manager.findOne(OperatorStock, {lock:{mode:'pessimistic_write'},
            where: { itemId: orderItem.itemId },
          });

          if (!operatorStock) {
            throw new ConflictException(
              `Please make a request for item ${orderItem.item?.name ?? orderItem.itemId} before trying to print`,
            );
          }

          if (operatorStock.quantity < unitPortion) {
            throw new ConflictException(
              `Insufficient stock for item: ${orderItem.item?.name}. Available: ${operatorStock.quantity}, Required: ${unitPortion}`,
            );
          }

          await queryRunner.manager.update(OperatorStock, operatorStock.id, {
            quantity: roundUnits(operatorStock.quantity - unitPortion),
          });
        }
      }

      await this.appendEvent(queryRunner, user, orderItemId, 'PRINT', additionalToProduce, dto.mode);

      const nextStatus = this.computeLineStatus({
        ...orderItem,
        quantityProduced: newProduced,
      } as any);

      await queryRunner.manager.update(OrderItems, orderItemId, {
        quantityProduced: newProduced,
        // Keep legacy column in sync (printing == production)
        quantityPrinted: newProduced,
        status: nextStatus,
      });

      record(order,user,action+' / '+orderItemId);await queryRunner.manager.save(order);
      await this.updateOrderStatus(orderItem.orderId,queryRunner);await queryRunner.commitTransaction();

      return this.orderItemsRepository.findOne({
        where: { id: orderItemId },
        relations: ['order', 'item', 'service', 'nonStockService', 'pricing', 'uom', 'components', 'components.item', 'components.uom', 'events'],
      });
    } catch (e) {
      await queryRunner.rollbackTransaction();
      throw e;
    } finally {
      await queryRunner.release();
    }
  }

  async recordQualityControl(orderItemId: string, dto: RecordStepQuantityDto,user:Staff) {
    const additional = this.clampNonNegativeFloat(dto.additionalQuantity);
    if (!(additional > 0)) {
      throw new BadRequestException('additionalQuantity must be a positive number');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const action='Quality control';
      const {order}=await this.authorize(queryRunner.manager,orderItemId,user,action);
      const orderItem = await queryRunner.manager.findOne(OrderItems, { where: { id: orderItemId } });
      if (!orderItem) {
        throw new NotFoundException('Order item not found');
      }

      const orderedQty = this.clampNonNegativeFloat(orderItem.quantity);
      const produced = this.clampNonNegativeFloat(orderItem.quantityProduced);
      const qc = this.clampNonNegativeFloat((orderItem as any).quantityQualityControlled);

      const remainingProducedToQc = Math.max(0, Math.min(orderedQty, produced) - qc);
      if (additional > remainingProducedToQc + 1e-9) {
        throw new BadRequestException(`Cannot QC ${additional}; only ${remainingProducedToQc} completed units remain for QC`);
      }

      const newQc = roundUnits(qc + additional);

      await this.appendEvent(queryRunner, user, orderItemId, 'QUALITY_CONTROL', additional);

      const nextStatus = this.computeLineStatus({
        ...orderItem,
        quantityQualityControlled: newQc,
      } as any);

      await queryRunner.manager.update(OrderItems, orderItemId, {
        quantityQualityControlled: newQc,
        status: nextStatus,
      });

      record(order,user,action+' / '+orderItemId);await queryRunner.manager.save(order);
      await this.updateOrderStatus(orderItem.orderId,queryRunner);await queryRunner.commitTransaction();

      return this.orderItemsRepository.findOne({
        where: { id: orderItemId },
        relations: ['order', 'item', 'service', 'nonStockService', 'pricing', 'uom', 'components', 'components.item', 'components.uom', 'events'],
      });
    } catch (e) {
      await queryRunner.rollbackTransaction();
      throw e;
    } finally {
      await queryRunner.release();
    }
  }

  async recordDelivery(orderItemId: string, dto: RecordStepQuantityDto,user:Staff) {
    const additional = this.clampNonNegativeFloat(dto.additionalQuantity);
    if (!(additional > 0)) {
      throw new BadRequestException('additionalQuantity must be a positive number');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const action='Delivery';
      const {order}=await this.authorize(queryRunner.manager,orderItemId,user,action);
      const orderItem = await queryRunner.manager.findOne(OrderItems, { where: { id: orderItemId } });
      if (!orderItem) {
        throw new NotFoundException('Order item not found');
      }

      const orderPayment = await queryRunner.manager.findOne(PaymentTerm, {
        where: { orderId: orderItem.orderId },
      });
      if (!orderPayment) {
        throw new ConflictException(
          'Order has no payment/credit terms. Assign a credit term before delivery.',
        );
      }
      if (!canDeliver(orderPayment.remainingAmount, orderPayment.creditTerm)) {
        throw new ConflictException(
          `Payment is not completed. Cannot deliver order with outstanding payment of ${orderPayment.remainingAmount}. Full payment is required for this credit term.`,
        );
      }

      const orderedQty = this.clampNonNegativeFloat(orderItem.quantity);
      const qc = this.clampNonNegativeFloat((orderItem as any).quantityQualityControlled);
      const delivered = this.clampNonNegativeFloat((orderItem as any).quantityDelivered);

      const remainingQcToDeliver = Math.max(0, Math.min(orderedQty, qc, authorizedQuantity(order,orderItem)) - delivered);
      if (additional > remainingQcToDeliver + 1e-9) {
        throw new BadRequestException(`Cannot deliver ${additional}; only ${remainingQcToDeliver} QC units remain to deliver`);
      }

      const newDelivered = roundUnits(delivered + additional);

      const receipt = await this.appendEvent(queryRunner, user, orderItemId, 'DELIVERY', additional);

      const nextStatus = this.computeLineStatus({
        ...orderItem,
        quantityDelivered: newDelivered,
      } as any);

      await queryRunner.manager.update(OrderItems, orderItemId, {
        quantityDelivered: newDelivered,
        status: nextStatus,
      });

      record(order,user,action+' / '+orderItemId+' / quantity '+additional);await queryRunner.manager.save(order);
      await this.updateOrderStatus(orderItem.orderId,queryRunner);await queryRunner.commitTransaction();

      return { ...orderItem, status:nextStatus, quantityDelivered:newDelivered, deliveryEventId:receipt.id };
    } catch (e) {
      await queryRunner.rollbackTransaction();
      throw e;
    } finally {
      await queryRunner.release();
    }
  }


  private async authorize(m:EntityManager,id:string,user:Staff,action:string){
    const actor=await this.withPermissions(user);
    const order=await m.createQueryBuilder(Order,'o').innerJoin('o.orderItems','line','line.id=:id',{id}).setLock('pessimistic_write').getOneOrFail();
    requireRelease(order,action==='Delivery');
    const line=await m.findOneOrFail(OrderItems,{where:{id}});
    if(['Print','Production'].includes(action)){
      allowPerm(actor,'jobs.progress', 'jobs.finish');
      if(actor.roles==='OPERATOR'&&!(await m.query('SELECT 1 FROM user_machine u JOIN items i ON i.machineId=u.machineId WHERE u.userId=? AND i.id=?',[actor.id,line.itemId])).length)throw new ConflictException('Machine is not assigned to this operator');
      if(!productionStatuses.includes(line.status))throw new ConflictException('Design must be ready for print');
    }else if(action==='Quality control'){
      allowPerm(actor,'jobs.progress', 'jobs.finish', 'jobs.approve');
      if(!['Approved','Production','Quality Control','Printed','Completed','Until Delivery'].includes(line.status))throw new ConflictException('Print must be ready for QC');
    }else if(action==='Delivery'){
      // Handover requires an explicit grant, even for administrators.
      if (!actor.permissions?.includes('jobs.deliver')) {
        throw new ForbiddenException('Customer handover requires delivery permission');
      }
    }else if(action==='Edited'){
      // Permission matrix: Upload and transfer designs = Admin / Design
      allowPerm(actor,'jobs.designProgress','jobs.transfer');
      if(!['Received','Rejected'].includes(line.status))throw new ConflictException('Already submitted');
    }else if(action==='Approved'){
      // Permission matrix: Approve jobs = Admin / Supervisor
      allowPerm(actor,'jobs.approve');
      if(!['Edited','Received','Rejected'].includes(line.status))throw new ConflictException('Nothing to approve');
    }else if(action==='Rejected'){
      allowPerm(actor,'jobs.reject','jobs.return');
      if(Number(line.quantityProduced))throw new ConflictException('Cannot reject after production started');
    }else allowPerm(actor,'jobs.approve','jobs.resolve');
    return {order,line,actor};
  }

  async update(id:string,dto:UpdateOrderItemDto,user:Staff){
    return this.dataSource.transaction(async m=>{
      const {order,line,actor}=await this.authorize(m,id,user,dto.status);
      if(dto.orderId&&dto.orderId!==order.id)throw new ConflictException('Order mismatch');
      // Designer transfer releases the line to the assigned operator.
      if(dto.status==='Edited'&&['Received','Rejected'].includes(line.status))line.status='Edited';
      else if(dto.status==='Approved'&&['Edited','Received','Rejected'].includes(line.status))line.status='Approved';
      else if(dto.status==='Rejected'&&!Number(line.quantityProduced))line.status='Rejected';
      else throw new BadRequestException('Use the relevant quantity action');
      record(order,actor,(line.status==='Edited'?'Sent design to production':line.status)+' / '+id);
      await m.save(order);await m.save(line);
      await this.updateOrderStatus(order.id,{manager:m});
      return {id,status:line.status};
    });
  }

  private async updateOrderStatus(orderId: string, queryRunner?: any) {
    const orderItems = await (queryRunner ? queryRunner.manager.find(OrderItems, {
      where: { orderId },
    }) : this.orderItemsRepository.find({
      where: { orderId },
    }));

    // Check if all statuses are the same
    const allReceived = orderItems.every(item => item.status === 'Received');
    const allPrinted = orderItems.every(item => item.status === 'Printed');
    const allCompleted = orderItems.every(item => item.status === 'Completed');
    const allDelivered = orderItems.every(item => item.status === 'Delivered');

    let newOrderStatus = 'Processing'; // Default status

    const order = await (queryRunner?.manager ?? this.orderRepository.manager)
      .findOneOrFail(Order,{where:{id:orderId}});
    if (!allDelivered && orderItems.some(item=>awaitingPickup(order,item))) {
      newOrderStatus=READY_FOR_DELIVERY;
    } else if (!allDelivered && orderItems.some(item => Number(item.quantityDelivered)>0)) {
      newOrderStatus='Partially Delivered';
    } else if (allReceived) {
      newOrderStatus = order.handoff?.released ? 'Design' : 'Pending';
    } else if (allPrinted) {
      newOrderStatus = 'Printed';
    } else if (allCompleted) {
      newOrderStatus = 'Completed';
    } else if (allDelivered) {
      newOrderStatus = 'Delivered';
    }

    if (newOrderStatus === 'Processing' && orderItems.some(line => Number(line.quantityProduced) > 0)) {
      newOrderStatus = 'In Production';
    }
    // Update the order status
    await (queryRunner ? queryRunner.manager.update(Order, orderId, {
      status: newOrderStatus,
    }) : this.orderRepository.update(orderId, {
      status: newOrderStatus,
    }));
  }
}
