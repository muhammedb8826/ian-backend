import {
  Req,
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
} from '@nestjs/common';
import { SaleItemsService } from './sale-items.service';
import { CreateSaleItemDto } from './dto/create-sale-item.dto';
import { UpdateSaleItemDto } from './dto/update-sale-item.dto';
import { RequirePermissions } from '../decorators';
@Controller('sale-items')
@RequirePermissions(
  'store_requests.read',
  'store_requests.manage',
  'operator_stock.read',
  'operator_stock.manage',
  'stock.read',
)
export class SaleItemsController {
  constructor(private readonly saleItemsService: SaleItemsService) {}

  @RequirePermissions('store_requests.create', 'store_requests.manage')
  @Post()
  create(@Body() createSaleItemDto: CreateSaleItemDto) {
    return this.saleItemsService.create(createSaleItemDto);
  }

  @Get(':saleId')
  findAll(@Param('saleId') saleId: string) {
    return this.saleItemsService.findAll(saleId);
  }

  @RequirePermissions('jobs.issue', 'jobs.returnStock', 'store_requests.manage')
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() updateSaleItemDto: UpdateSaleItemDto,
    @Req() req,
  ) {
    return this.saleItemsService.update(id, updateSaleItemDto, {
      ...req.user,
      permissions: req.permissionCodes,
    });
  }

  @RequirePermissions('store_requests.create', 'store_requests.manage')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.saleItemsService.remove(id);
  }
}
