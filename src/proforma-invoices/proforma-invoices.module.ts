import { PricingModule } from '../pricing/pricing.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProformaInvoicesService } from './proforma-invoices.service';
import { ProformaInvoicesController } from './proforma-invoices.controller';
import { ProformaInvoice } from 'src/entities/proforma-invoice.entity';
import { ProformaInvoiceItem } from 'src/entities/proforma-invoice-item.entity';
import { Pricing } from 'src/entities/pricing.entity';
import { Customer } from 'src/entities/customer.entity';
import { OrdersModule } from 'src/orders/orders.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProformaInvoice,
      ProformaInvoiceItem,
      Pricing,
      Customer,
    ]),
    PricingModule, OrdersModule,
  ],
  controllers: [ProformaInvoicesController],
  providers: [ProformaInvoicesService],
  exports: [ProformaInvoicesService],
})
export class ProformaInvoicesModule {}
