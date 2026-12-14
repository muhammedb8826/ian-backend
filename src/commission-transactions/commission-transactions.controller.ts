import { Controller, Get, Post, Body, Patch, Param, Delete } from '@nestjs/common';
import { CommissionTransactionsService } from './commission-transactions.service';
import { CreateCommissionTransactionDto } from './dto/create-commission-transaction.dto';
import { UpdateCommissionTransactionDto } from './dto/update-commission-transaction.dto';
import { RequirePermissions } from '../decorators';
@Controller('commission-transactions')
@RequirePermissions('reports.read', 'expenses.read', 'expenses.manage', 'commissions.read')
export class CommissionTransactionsController {
  constructor(private readonly commissionTransactionsService: CommissionTransactionsService) {}

  @RequirePermissions('commissions.manage')
  @Post()
  create(@Body() createCommissionTransactionDto: CreateCommissionTransactionDto) {
    return this.commissionTransactionsService.create(createCommissionTransactionDto);
  }

  @Get()
  findAll() {
    return this.commissionTransactionsService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.commissionTransactionsService.findOne(id);
  }

  @RequirePermissions('commissions.manage')
  @Patch(':id')
  update(@Param('id') id: string, @Body() updateCommissionTransactionDto: UpdateCommissionTransactionDto) {
    return this.commissionTransactionsService.update(id, updateCommissionTransactionDto);
  }

  @RequirePermissions('commissions.manage')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.commissionTransactionsService.remove(id);
  }
}
