import { Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { OperatorStockService } from './operator-stock.service';
import { CreateOperatorStockDto } from './dto/create-operator-stock.dto';
import { UpdateOperatorStockDto } from './dto/update-operator-stock.dto';
import { RequirePermissions } from '../decorators';
@Controller('operator-stocks')
@RequirePermissions('store_requests.read', 'store_requests.manage', 'operator_stock.read', 'operator_stock.manage', 'stock.read')
export class OperatorStockController {
  constructor(private readonly operatorStockService: OperatorStockService) {}

  @RequirePermissions('jobs.issue')
  @Post()
  create(@Body() createOperatorStockDto: CreateOperatorStockDto) {
    return this.operatorStockService.create(createOperatorStockDto);
  }

  @Get()
  findAll(@Query('page') page:number = 1, @Query('limit') limit: number = 10, @Query('search') search?: string) {
    const skip = (page - 1) * limit
    const take = limit
    return this.operatorStockService.findAll(skip, take, search);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.operatorStockService.findOne(id);
  }

  @RequirePermissions('jobs.issue')
  @Patch(':id')
  update(@Param('id') id: string, @Body() updateOperatorStockDto: UpdateOperatorStockDto) {
    return this.operatorStockService.update(id, updateOperatorStockDto);
  }

  @RequirePermissions('jobs.issue')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.operatorStockService.remove(id);
  }
}
