import { Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { SalesService } from './sales.service';
import { CreateSaleDto } from './dto/create-sale.dto';
import { UpdateSaleDto } from './dto/update-sale.dto';
import { RequirePermissions } from '../decorators';
@Controller('sales')
@RequirePermissions('store_requests.read', 'store_requests.manage', 'operator_stock.read', 'operator_stock.manage', 'stock.read')
export class SalesController {
  constructor(private readonly salesService: SalesService) {}

  @RequirePermissions('store_requests.create', 'store_requests.manage')
  @Post()
  create(@Body() createSaleDto: CreateSaleDto) {
    return this.salesService.create(createSaleDto);
  }

  @Get()
  findAll(
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('search') search?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('status') status?: string,
  ) {
    const skip = (page - 1) * limit;
    const take = limit;
    return this.salesService.findAll(skip, take, {
      search,
      startDate,
      endDate,
      status,
    });
  }

  @Get('all')
  findAllSales() {
    return this.salesService.findAllSales();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.salesService.findOne(id);
  }

  @RequirePermissions('store_requests.create', 'store_requests.manage')
  @Patch(':id')
  update(@Param('id') id: string, @Body() updateSaleDto: UpdateSaleDto) {
    return this.salesService.update(id, updateSaleDto);
  }

  @RequirePermissions('store_requests.create', 'store_requests.manage')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.salesService.remove(id);
  }
}
