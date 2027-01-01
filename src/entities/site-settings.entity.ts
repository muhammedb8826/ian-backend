import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('site_settings')
export class SiteSettings {
  @Column({type:'mediumtext',nullable:true,select:false})
  stampData: string | null;
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ default: 'IAN Print' })
  companyName: string;

  @Column({ type: 'text', nullable: true })
  address: string;

  @Column({ nullable: true })
  phone: string;

  @Column({ nullable: true })
  email: string;

  @Column({ nullable: true })
  taxId: string;

  @Column({ nullable: true })
  website: string;

  /** Stored filename under /uploads */
  @Column({ nullable: true })
  logoFilename: string;

  @Column({ type: 'text', nullable: true })
  invoiceFooter: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
