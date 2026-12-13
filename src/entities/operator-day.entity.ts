import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('operator_days')
export class OperatorDay {
  @PrimaryColumn({ type: 'date' }) day: string;
  @PrimaryColumn({ length: 36 }) actorId: string;
  @Column({ length: 1000 }) summary: string;
  @Column({ length: 500 }) blockers: string;
  @UpdateDateColumn() updatedAt: Date;
}
