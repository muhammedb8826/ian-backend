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

@Entity('proforma_invoices')
export class ProformaInvoice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  series: string;

  @Column()
  customerId: string;

  /** Draft | Sent | Accepted | Converted | Rejected | Expired | Cancelled */
  @Column({ default: 'Draft' })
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

  @Column({ default: 0 })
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
