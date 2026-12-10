import { Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { ItemsService } from './items.service';
import { CreateItemDto } from './dto/create-item.dto';
import { UpdateItemDto } from './dto/update-item.dto';
import { RequirePermissions } from '../decorators';
@Controller('items')
@RequirePermissions('items.manage', 'machines.manage', 'services.manage', 'item_bom.manage')
export class ItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  @Post()
  create(@Body() createItemDto: CreateItemDto) {
    return this.itemsService.create(createItemDto);
  }

  @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get()
  findAll(@Query('page') page:number = 1, @Query('limit') limit: number = 10, @Query('search') search?: string) {
    const skip = (page - 1) * limit
    const take = limit
    return this.itemsService.findAll(skip, take, search);
  }

  @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get('all')
  findAllItems() {
    return this.itemsService.findAllItems();
  }



  @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.itemsService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateItemDto: UpdateItemDto) {
    return this.itemsService.update(id, updateItemDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.itemsService.remove(id);
  }
}
