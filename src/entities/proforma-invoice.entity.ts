import { measurement } from '../stock-units';
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  OneToMany,
} from 'typeorm';
import { Customer } from './customer.entity';
import { SalesPartner } from './sales-partner.entity';
import { Order } from './order.entity';
import { ProformaInvoiceItem } from './proforma-invoice-item.entity';
import { CreditTerm } from '../enums/credit-term.enum';

@Entity('proforma_invoices')
export class ProformaInvoice {
  @Column({nullable:true})
  approvedBy:string;

  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  series: string;

  @Column()
  customerId: string;

  /**
   * PendingApproval | Approved | Draft | Sent | Accepted | Converted | Rejected
   * Create starts at PendingApproval (supervisor gate before job convert).
   */
  @Column({ default: 'PendingApproval' })
  status: string;

  @Column({ type: 'datetime', nullable: true })
  issueDate: Date;

  @Column({ type: 'datetime', nullable: true })
  validUntil: Date;

  @Column({ type: 'datetime', nullable: true })
  deliveryDate: Date;

  @Column({ nullable: true })
  orderSource: string;

  @Column('float', { default: 0 })
  totalAmount: number;

  @Column('float', { default: 0 })
  tax: number;

  @Column('float', { default: 0 })
  grandTotal: number;

  @Column({ ...measurement, default: 0 })
  totalQuantity: number;

  @Column({ nullable: true })
  internalNote: string;

  @Column('simple-array', { nullable: true })
  fileNames: string[];

  @Column({ nullable: true })
  salesPartnersId: string;

  @Column({ nullable: true })
  convertedOrderId: string;

  @Column({ type: 'datetime', nullable: true })
  convertedAt: Date;

  @Column({ type: 'datetime', nullable: true })
  acceptedAt: Date;

  /**
   * ERP commercial lock: once true (on Accept), unit prices / totals
   * cannot be changed. Conversion uses these frozen amounts.
   */
  @Column({ default: false })
  pricesLocked: boolean;

  @Column({ type: 'datetime', nullable: true })
  pricesLockedAt: Date;

  /**
   * Payment / credit threshold carried into the order on convert.
   * full_credit | advance_30 | advance_50 | full_payment
   */
  @Column({
    type: 'enum',
    enum: CreditTerm,
    default: CreditTerm.FULL_PAYMENT,
  })
  creditTerm: CreditTerm;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @OneToMany(() => ProformaInvoiceItem, (item) => item.proformaInvoice, {
    cascade: true,
  })
  items: ProformaInvoiceItem[];

  @ManyToOne(() => Customer, { nullable: true })
  @JoinColumn({ name: 'customerId' })
  customer: Customer;

  @ManyToOne(() => SalesPartner, { nullable: true })
  @JoinColumn({ name: 'salesPartnersId' })
  salesPartner: SalesPartner;

  @ManyToOne(() => Order, { nullable: true })
  @JoinColumn({ name: 'convertedOrderId' })
  convertedOrder: Order;
}
