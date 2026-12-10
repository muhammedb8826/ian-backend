import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { RolePermission } from './role-permission.entity';

@Entity('rbac_permission')
export class Permission {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Stable machine key, e.g. orders.read */
  @Column({ unique: true, length: 100 })
  code: string;

  @Column({ length: 150 })
  name: string;

  /** Grouping for UI matrices, e.g. orders, users, settings */
  @Column({ length: 80 })
  module: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ default: true })
  isActive: boolean;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @OneToMany(() => RolePermission, (rp) => rp.permission)
  rolePermissions: RolePermission[];
}
