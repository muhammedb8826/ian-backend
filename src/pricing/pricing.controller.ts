import {allow} from '../orders/handoff';
import { Req, Controller, Get, Post, Body, Patch, Param, Delete, Query, ParseUUIDPipe } from '@nestjs/common';
import { PricingService } from './pricing.service';
import { CreatePricingDto } from './dto/create-pricing.dto';
import { UpdatePricingDto } from './dto/update-pricing.dto';
import { RequirePermissions } from '../decorators';
@Controller('pricing')
@RequirePermissions('settings.manage')
export class PricingController {
  constructor(private readonly pricingService: PricingService) {}

  @RequirePermissions('catalog.read','items.read','services.read','jobs.approve','settings.manage')
  @Get(':id/production-cost')
  productionCost(@Req() req,@Param('id',new ParseUUIDPipe()) id:string,@Query() query:Record<string,string>){
    allow(req.user,'SUPERVISOR');
    return this.pricingService.productionCost(id,query);
  }

  @RequirePermissions('catalog.read','items.read','services.read','jobs.approve','settings.manage')
  @Patch(':id/production-cost')
  saveProductionCost(@Req() req,@Param('id',new ParseUUIDPipe()) id:string,@Body('rules') rules:unknown){
    allow(req.user);
    return this.pricingService.saveProductionCost(id,rules,req.user.id);
  }

  @Post()
  create(@Body() createPricingDto: CreatePricingDto) {
    console.log(createPricingDto)
    return this.pricingService.create(createPricingDto);
  }

    @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get()
  findAll(@Query('page') page:number = 1, @Query('limit') limit: number = 10, @Query('search') search?: string) {
    const skip = (page - 1) * limit
    const take = limit
    return this.pricingService.findAll(skip, take, search);
  }

    @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get('all')
  findAllPricing() {
    return this.pricingService.findAllPricing();
  }

  /**
   * Single-level BOM standard cost roll-up (read-only). Must stay above `GET :id` so `standard-cost-preview` is not parsed as an id.
   */
    @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get('standard-cost-preview')
  standardCostPreview(
    @Query('itemId', new ParseUUIDPipe()) itemId: string,
    @Query('serviceId', new ParseUUIDPipe()) serviceId: string,
    @Query('nonStockService') nonStockServiceRaw?: string,
  ) {
    const nonStockService =
      nonStockServiceRaw === 'true' ||
      nonStockServiceRaw === '1' ||
      String(nonStockServiceRaw).toLowerCase() === 'yes';
    return this.pricingService.standardCostPreview(itemId, serviceId, nonStockService);
  }

    @RequirePermissions('catalog.read', 'items.read', 'services.read', 'machines.read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.pricingService.findOne(id);
  }

    @Patch(':id')
  update(@Param('id') id: string, @Body() updatePricingDto: UpdatePricingDto) {
    return this.pricingService.update(id, updatePricingDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.pricingService.remove(id);
  }
}
