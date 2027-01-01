import { measurement } from '../stock-units';
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Item } from './item.entity';
import { Service } from './service.entity';
import { NonStockService } from './non-stock-service.entity';
import { Pricing } from './pricing.entity';
import { UOM } from './uom.entity';
import { ProformaInvoice } from './proforma-invoice.entity';

@Entity('proforma_invoice_items')
export class ProformaInvoiceItem {
  @Column({ type: 'decimal', precision: 16, scale: 2, nullable: true })
  costOverride: number | null;

  @Column({type:'simple-json',nullable:true})
  costBreakdown?: {name:string;amount:number;quantity?:number;unitCost?:number}[] | null;

  @Column({default:false})
  mergeStandardCost?: boolean;

  @Column({type:'decimal',precision:8,scale:2,nullable:true})
  quoteMarkup?: number | null;

  @Column({default:false})
  marginException: boolean;
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  proformaInvoiceId: string;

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

  @Column({ default: 0 })
  level: number;

  @Column('float', { default: 0 })
  totalAmount: number;

  @Column()
  uomId: string;

  @Column({ ...measurement, default: 0 })
  quantity: number;

  /** Quoted / negotiated unit price (may override the price list). */
  @Column('float', { default: 0 })
  unitPrice: number;

  /** Snapshot of catalog/list unit price when the line was priced. */
  @Column('float', { default: 0 })
  listUnitPrice: number;

  /** True when unitPrice differs from the catalog list price. */
  @Column({ default: false })
  isPriceOverridden: boolean;

  @Column({ nullable: true })
  description: string;

  @Column({ default: false })
  isDiscounted: boolean;

  @Column()
  pricingId: string;

  @Column()
  baseUomId: string;

  @Column({ ...measurement, default: 0 })
  unit: number;

  /** JSON snapshot of BOM/components at quote time (optional). */
  @Column({ type: 'text', nullable: true })
  componentsJson: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @ManyToOne(() => ProformaInvoice, (proforma) => proforma.items, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'proformaInvoiceId' })
  proformaInvoice: ProformaInvoice;

  @ManyToOne(() => Item, { nullable: true })
  @JoinColumn({ name: 'itemId' })
  item: Item;

  @ManyToOne(() => Service, { nullable: true })
  @JoinColumn({ name: 'serviceId' })
  service: Service;

  @ManyToOne(() => NonStockService, { nullable: true })
  @JoinColumn({ name: 'nonStockServiceId' })
  nonStockService: NonStockService;

  @ManyToOne(() => Pricing, { nullable: true })
  @JoinColumn({ name: 'pricingId' })
  pricing: Pricing;

  @ManyToOne(() => UOM, { nullable: true })
  @JoinColumn({ name: 'uomId' })
  uom: UOM;

  @ManyToOne(() => UOM, { nullable: true })
  @JoinColumn({ name: 'baseUomId' })
  baseUom: UOM;
}
