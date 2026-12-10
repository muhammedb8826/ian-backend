import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
} from 'typeorm';
import { Order } from './order.entity';
import { CustomerType } from '../enums/customer-type.enum';

@Entity('customers')
export class Customer {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({
    type: 'enum',
    enum: CustomerType,
    default: CustomerType.WALK_IN,
  })
  customerType: CustomerType;

  @Column()
  fullName: string;

  @Column({ nullable: true, type: 'varchar' })
  email: string | null;

  @Column({ unique: true })
  phone: string;

  @Column({ nullable: true, type: 'varchar' })
  company: string | null;

  @Column({ nullable: true, type: 'varchar' })
  tin: string | null;

  @Column({ nullable: true, type: 'varchar' })
  address: string | null;

  @Column({ nullable: true, type: 'varchar' })
  description: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @OneToMany(() => Order, (order) => order.customer)
  orders: Order[];
}
