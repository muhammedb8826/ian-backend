import { Req, Controller, Get, Post, Body, Patch, Param, Query } from '@nestjs/common';
import { OrderItemsService } from './order-items.service';
import { UpdateOrderItemDto } from './dto/update-order-item.dto';
import { RecordProductionDto } from './dto/record-production.dto';
import { RecordPrintDto } from './dto/record-print.dto';
import { RecordStepQuantityDto } from './dto/record-step-quantity.dto';
import { RequirePermissions } from '../decorators';

@Controller('order-items')
@RequirePermissions('orders.read')
export class OrderItemsController {
  constructor(private readonly orderItemsService: OrderItemsService) {}

  private staff(req: any) {
    return { ...req.user, permissions: req.permissionCodes };
  }

  @RequirePermissions('jobs.progress', 'jobs.finish', 'orders.update')
  @Post(':id/record-production')
  async recordProduction(@Param('id') id: string, @Body() dto: RecordProductionDto, @Req() req) {
    return this.orderItemsService.recordProduction(id, dto, this.staff(req));
  }

  @RequirePermissions('jobs.progress', 'jobs.finish', 'orders.update')
  @Post(':id/record-print')
  async recordPrint(@Param('id') id: string, @Body() dto: RecordPrintDto, @Req() req) {
    return this.orderItemsService.recordPrint(id, dto, this.staff(req));
  }

  @RequirePermissions('jobs.progress', 'jobs.finish', 'orders.update')
  @Post(':id/record-quality-control')
  async recordQualityControl(@Param('id') id: string, @Body() dto: RecordStepQuantityDto, @Req() req) {
    return this.orderItemsService.recordQualityControl(id, dto, this.staff(req));
  }

  @RequirePermissions('jobs.deliver')
  @Post(':id/record-delivery')
  async recordDelivery(@Param('id') id: string, @Body() dto: RecordStepQuantityDto, @Req() req) {
    return this.orderItemsService.recordDelivery(id, dto, this.staff(req));
  }

  @Get('all')
  async findAllOrderItems(
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('search') search?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('item') item?: string,
    @Query('status') status?: string,
  ) {
    const skip = (page - 1) * limit;
    const take = limit;
    return this.orderItemsService.findAllOrderItems(skip, take, search, startDate, endDate, item, status);
  }

  @Get(':orderId')
  async findAll(@Param('orderId') orderId: string, @Req() req) {
    return this.orderItemsService.findAll(orderId, this.staff(req));
  }

  @RequirePermissions(
    'jobs.designProgress',
    'jobs.transfer',
    'jobs.approve',
    'jobs.reject',
    'jobs.return',
    'orders.update',
  )
  @Patch(':id')
  async update(@Param('id') id: string, @Body() updateOrderItemDto: UpdateOrderItemDto, @Req() req) {
    return this.orderItemsService.update(id, updateOrderItemDto, this.staff(req));
  }
}
