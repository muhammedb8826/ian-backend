import { Req } from '@nestjs/common';
import { allow, allowPerm } from '../orders/handoff';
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
import { RequirePermissions } from '../decorators';

@Controller('proforma-invoices')
@RequirePermissions('customers.read', 'customers.manage', 'proformas.read')
export class ProformaInvoicesController {
  constructor(private readonly proformaInvoicesService: ProformaInvoicesService) {}

  private staff(req: any) {
    return { ...req.user, permissions: req.permissionCodes };
  }

  @RequirePermissions('proformas.create')
  @Post()
  create(@Body() dto: CreateProformaInvoiceDto,@Req() req) {
    return this.proformaInvoicesService.create(dto,req.user.roles);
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

  @RequirePermissions('proformas.update')
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateProformaInvoiceDto,@Req() req) {
    return this.proformaInvoicesService.update(id, dto,req.user.roles);
  }

  @RequirePermissions('proformas.delete')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.proformaInvoicesService.remove(id);
  }

  /** Permission matrix: Approve jobs = Admin / Supervisor only */
  @RequirePermissions('jobs.approve')
  @Post(':id/approve')
  approve(@Param('id') id: string, @Req() req) {
    allowPerm(this.staff(req), 'jobs.approve');
    return this.proformaInvoicesService.approve(id, req.user.id);
  }

  @RequirePermissions('proformas.workflow')
  @Post(':id/send')
  send(@Param('id') id: string) {
    return this.proformaInvoicesService.markSent(id);
  }

  @RequirePermissions('proformas.workflow')
  @Post(':id/accept')
  accept(@Param('id') id: string) {
    return this.proformaInvoicesService.accept(id);
  }

  @RequirePermissions('jobs.reject', 'jobs.approve')
  @Post(':id/reject')
  reject(@Param('id') id: string, @Req() req) {
    allowPerm(this.staff(req), 'jobs.reject', 'jobs.approve');
    return this.proformaInvoicesService.reject(id);
  }

  @RequirePermissions('proformas.workflow')
  @Post(':id/reopen')
  reopen(
    @Param('id') id: string,
    @Body() body?: { status?: 'Draft' | 'PendingApproval' | 'Sent' },
  ) {
    return this.proformaInvoicesService.reopen(
      id,
      body?.status === 'Draft' ? 'Draft' : 'PendingApproval',
    );
  }

  @RequirePermissions('proformas.workflow')
  @Post(':id/convert-to-order')
  convertToOrder(@Param('id') id: string, @Req() req) {
    allow(req.user, 'RECEPTION');
    return this.proformaInvoicesService.convertToOrder(id, req.user);
  }
}
