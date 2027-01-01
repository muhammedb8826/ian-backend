import { measurement } from '../stock-units';
import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, JoinColumn, OneToMany } from 'typeorm';
import { Item } from './item.entity';
import { Order } from './order.entity';
import { Pricing } from './pricing.entity';
import { UOM } from './uom.entity';
import { Service } from './service.entity';
import { NonStockService } from './non-stock-service.entity';
import { OrderItemNotes } from './order-item-notes.entity';
import { OrderItemComponent } from './order-item-component.entity';
import { OrderItemEvent } from './order-item-event.entity';

@Entity('order_items')
export class OrderItems {
  @Column({ type: 'decimal', precision: 16, scale: 2, nullable: true })
  costOverride: number | null;

  @Column({type:'simple-json',nullable:true})
  costBreakdown?: {name:string;amount:number;quantity?:number;unitCost?:number}[] | null;

  @Column({default:false})
  mergeStandardCost?: boolean;

  @Column({type:'decimal',precision:4,scale:2,nullable:true})
  quoteMargin?: number | null;
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  orderId: string;

  @Column()
  itemId: string;

  @Column({ nullable: true })
  serviceId: string;

  @Column({ nullable: true })
  nonStockServiceId: string;

  @Column({ default: false })
  isNonStockService: boolean;

  @Column({ ...measurement, nullable: true })
  width: number;

  @Column({ ...measurement, nullable: true })
  height: number;

  @Column('float', { nullable: true })
  discount: number;

  @Column()
  level: number;

  @Column('float')
  totalAmount: number;

  @Column()
  adminApproval: boolean;

  @Column()
  uomId: string;

  @Column({ ...measurement })
  quantity: number;

  /** Cumulative units completed by production; stock is deducted proportionally per increment. */
  @Column({ ...measurement, default: 0 })
  quantityProduced: number;

  /** Cumulative units that have been printed/recorded as printed. */
  @Column({ ...measurement, default: 0 })
  quantityPrinted: number;

  /** Cumulative units that passed quality control. */
  @Column({ ...measurement, default: 0 })
  quantityQualityControlled: number;

  /** Cumulative units delivered to the customer. */
  @Column({ ...measurement, default: 0 })
  quantityDelivered: number;

  @Column('float')
  unitPrice: number;

  @Column({ nullable: true })
  description: string;

  @Column()
  status: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @Column()
  isDiscounted: boolean;

  @Column()
  pricingId: string;

  @Column()
  baseUomId: string;

  @Column({ ...measurement })
  unit: number;

  @Column('float', { default: 0 })
  totalCost: number;

  @Column({ default: false })
  costCaptured: boolean;

  @Column('float', { default: 0 })
  sales: number;

  @OneToMany(() => OrderItemNotes, orderItemNotes => orderItemNotes.orderItem)
  orderItemNotes: OrderItemNotes[];

  @OneToMany(() => OrderItemComponent, component => component.orderItem)
  components: OrderItemComponent[];

  @OneToMany(() => OrderItemEvent, event => event.orderItem)
  events: OrderItemEvent[];

  @ManyToOne(() => Item, item => item.OrderItems)
  @JoinColumn({ name: 'itemId' })
  item: Item;

  @ManyToOne(() => Order, order => order.orderItems)
  @JoinColumn({ name: 'orderId' })
  order: Order;

  @ManyToOne(() => Pricing, pricing => pricing.orderItems)
  @JoinColumn({ name: 'pricingId' })
  pricing: Pricing;

  @ManyToOne(() => UOM, uom => uom.orderItems)
  @JoinColumn({ name: 'uomId' })
  uom: UOM;

  @ManyToOne(() => UOM, baseUom => baseUom.baseOrderItems)
  @JoinColumn({ name: 'baseUomId' })
  baseUom: UOM;

  @ManyToOne(() => Service, service => service.orderItems)
  @JoinColumn({ name: 'serviceId' })
  service: Service;

  @ManyToOne(() => NonStockService, nonStockService => nonStockService.orderItems)
  @JoinColumn({ name: 'nonStockServiceId' })
  nonStockService: NonStockService;
}