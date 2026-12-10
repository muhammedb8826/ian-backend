import { Controller, Get, Post, Body, Patch, Param, Delete } from '@nestjs/common';
import { PaymentTransactionsService } from './payment-transactions.service';
import { CreatePaymentTransactionDto } from './dto/create-payment-transaction.dto';
import { UpdatePaymentTransactionDto } from './dto/update-payment-transaction.dto';
import { RequirePermissions } from '../decorators';
@Controller('payment-transactions')
@RequirePermissions('reports.read', 'expenses.read', 'expenses.manage', 'commissions.read')
export class PaymentTransactionsController {
  constructor(private readonly paymentTransactionsService: PaymentTransactionsService) {}

  @Post()
  create(@Body() createPaymentTransactionDto: CreatePaymentTransactionDto) {
    return this.paymentTransactionsService.create(createPaymentTransactionDto);
  }

  @Get()
  findAll() {
    return this.paymentTransactionsService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.paymentTransactionsService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updatePaymentTransactionDto: UpdatePaymentTransactionDto) {
    return this.paymentTransactionsService.update(id, updatePaymentTransactionDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.paymentTransactionsService.remove(id);
  }
}
