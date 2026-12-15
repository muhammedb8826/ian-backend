import { Req, Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { RequirePermissions } from '../decorators';
@Controller('orders')
@RequirePermissions('orders.read')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) { }


  @RequirePermissions('orders.create')
  @Post()
  create(@Body() dto:CreateOrderDto,@Req() req){return this.ordersService.create(dto,req.user)}
  @RequirePermissions('payments.manage', 'jobs.release', 'jobs.confirm', 'jobs.payment')
  @Patch(':id/finance')
  finance(@Param('id') id:string,@Body() body:any,@Req() req){
    return this.ordersService.finance(id,body,{...req.user,permissions:req.permissionCodes})
  }
  @Get('notifications')
  @RequirePermissions('account.manage','orders.read','proformas.read','purchases.read','store_requests.read')
  notifications(@Req() req) {
    return this.ordersService.notifications({...req.user,permissions:req.permissionCodes});
  }

  @Get()
  async findAll(
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('search') search?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('item1') item1?: string,
    @Query('item2') item2?: string,
    @Query('item3') item3?: string,
    @Query('deliveryDate') deliveryDate?: string,
    @Query('paymentStatus') paymentStatus?: string,
    @Query('status') status?: string,
  ) {
    const skip = (page - 1) * limit
    const take = limit
    return this.ordersService.findAll(skip, take, search, startDate, endDate, item1, item2, item3, deliveryDate, paymentStatus, status);
  }

    @Get('all')
  async findAllOrders(@Req() req) {
    return this.ordersService.findAllOrders(req.user);
  }

  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.ordersService.findOne(id);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() updateOrderDto: UpdateOrderDto,@Req() req) {
    return this.ordersService.update(id, updateOrderDto,req.user);
  }

  @RequirePermissions('orders.delete')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.ordersService.remove(id);
  }

  @RequirePermissions('reports.read')
  @Get(':id/profit')
  async calculateProfit(@Param('id') id: string) {
    return this.ordersService.calculateOrderProfit(id);
  }

  @RequirePermissions('reports.read')
  @Get('profit/filtered')
  async calculateFilteredProfit(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('search') search?: string,
    @Query('item1') item1?: string,
    @Query('item2') item2?: string,
    @Query('item3') item3?: string,
  ) {
    return this.ordersService.calculateFilteredOrdersProfit(
      startDate,
      endDate,
      search,
      item1,
      item2,
      item3
    );
  }

  @RequirePermissions('reports.read')
  @Get('report/company')
  async generateCompanyReport(
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('search') search?: string,
    @Query('item1') item1?: string,
    @Query('item2') item2?: string,
    @Query('item3') item3?: string,
  ) {
    const skip = (page - 1) * limit
    const take = limit
    return this.ordersService.generateCompanyReport(
      skip,
      take,
      startDate,
      endDate,
      search,
      item1,
      item2,
      item3
    );
  }
}
