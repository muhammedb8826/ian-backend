import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('payment_methods')
export class PaymentMethod {
  @PrimaryColumn({ length: 80 })
  code: string;

  @Column({ length: 80, unique: true })
  name: string;

  @Column({ default: true })
  active: boolean;
}
