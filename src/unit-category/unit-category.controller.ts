import { Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { UnitCategoryService } from './unit-category.service';
import { CreateUnitCategoryDto } from './dto/create-unit-category.dto';
import { UpdateUnitCategoryDto } from './dto/update-unit-category.dto';
import { RequirePermissions } from '../decorators';
@Controller('unit-category')
@RequirePermissions('items.manage', 'machines.manage', 'services.manage', 'item_bom.manage')
export class UnitCategoryController {
  constructor(private readonly unitCategoryService: UnitCategoryService) {}

  @Post()
  create(@Body() createUnitCategoryDto: CreateUnitCategoryDto) {
    return this.unitCategoryService.create(createUnitCategoryDto);
  }

  @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get()
  findAll(@Query('page') page:number = 1, @Query('limit') limit: number = 10, @Query('search') search?: string) {
    const skip = (page - 1) * limit
    const take = limit
    return this.unitCategoryService.findAll(skip, take, search);
  }

  @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get('all')
  findAllUnitCategory() {
    return this.unitCategoryService.findAllUnitCategory();
  }

  @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.unitCategoryService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateUnitCategoryDto: UpdateUnitCategoryDto) {
    return this.unitCategoryService.update(id, updateUnitCategoryDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.unitCategoryService.remove(id);
  }
}
