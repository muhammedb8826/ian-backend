import { measurement } from '../stock-units';
import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { OrderItems } from './order-item.entity';

export type OrderItemEventType =
  | 'PRODUCTION'
  | 'PRINT'
  | 'QUALITY_CONTROL'
  | 'DELIVERY';

@Entity('order_item_events')
export class OrderItemEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  orderItemId: string;

  @ManyToOne(() => OrderItems, (orderItem) => orderItem.events, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'orderItemId' })
  orderItem: OrderItems;

  @Column({ type: 'varchar', length: 32 })
  type: OrderItemEventType;

  @Column({ ...measurement })
  quantity: number;

  /** Optional freeform note describing why/what was recorded. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  note?: string | null;

  @Column({ nullable: true, length: 36 })
  actorId?: string;

  @Column({ nullable: true })
  machineName?: string;

  @Column({ type: 'json', nullable: true, select: false })
  deliveryNote?: DeliverySnapshot;

  @CreateDateColumn()
  createdAt: Date;
}

export interface DeliverySnapshot {
  series: string;
  customer: string;
  contact: string;
  phone: string;
  issuedBy: string;
  item: string;
  service: string;
  description: string;
  unit: string;
  ordered: number;
  remaining: number;
}
