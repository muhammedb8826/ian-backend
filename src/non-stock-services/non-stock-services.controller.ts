import { Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { NonStockServicesService } from './non-stock-services.service';
import { CreateNonStockServiceDto } from './dto/create-non-stock-service.dto';
import { UpdateNonStockServiceDto } from './dto/update-non-stock-service.dto';
import { RequirePermissions } from '../decorators';
@Controller('non-stock-services')
@RequirePermissions('items.manage', 'machines.manage', 'services.manage', 'item_bom.manage')
export class NonStockServicesController {
  constructor(private readonly nonStockServicesService: NonStockServicesService) {}

    @Post()
  create(@Body() createNonStockServiceDto: CreateNonStockServiceDto) {
    return this.nonStockServicesService.create(createNonStockServiceDto);
  }

  @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get()
  findAll(@Query('page') page:number = 1, @Query('limit') limit: number = 10, @Query('search') search?: string) {
    const skip = (page - 1) * limit
    const take = limit
    return this.nonStockServicesService.findAll(skip, take, search);
  }

    @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get('all')
  findAllNonStockServices() {
    return this.nonStockServicesService.findAllNonStockServices();
  }

    @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.nonStockServicesService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateNonStockServiceDto: UpdateNonStockServiceDto) {
    return this.nonStockServicesService.update(id, updateNonStockServiceDto);
  }

    @Delete(':id')
  remove(@Param('id') id: string) {
    return this.nonStockServicesService.remove(id);
  }
}
