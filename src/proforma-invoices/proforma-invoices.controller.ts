import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ProformaInvoicesService } from './proforma-invoices.service';
import { CreateProformaInvoiceDto } from './dto/create-proforma-invoice.dto';
import { UpdateProformaInvoiceDto } from './dto/update-proforma-invoice.dto';

@Controller('proforma-invoices')
export class ProformaInvoicesController {
  constructor(private readonly proformaInvoicesService: ProformaInvoicesService) {}

  @Post()
  create(@Body() dto: CreateProformaInvoiceDto) {
    return this.proformaInvoicesService.create(dto);
  }

  @Get()
  findAll(
    @Query('page') page = 1,
    @Query('limit') limit = 10,
    @Query('search') search?: string,
    @Query('status') status?: string,
  ) {
    const skip = (Number(page) - 1) * Number(limit);
    return this.proformaInvoicesService.findAll(skip, Number(limit), search, status);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.proformaInvoicesService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateProformaInvoiceDto) {
    return this.proformaInvoicesService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.proformaInvoicesService.remove(id);
  }

  @Post(':id/send')
  markSent(@Param('id') id: string) {
    return this.proformaInvoicesService.markSent(id);
  }

  @Post(':id/accept')
  accept(@Param('id') id: string) {
    return this.proformaInvoicesService.accept(id);
  }

  @Post(':id/reject')
  reject(@Param('id') id: string) {
    return this.proformaInvoicesService.reject(id);
  }

  @Post(':id/convert-to-order')
  convertToOrder(@Param('id') id: string) {
    return this.proformaInvoicesService.convertToOrder(id);
  }
}
