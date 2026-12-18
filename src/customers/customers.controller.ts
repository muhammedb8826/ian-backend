import { Req, Controller, Get, Post, Body, Patch, Param, Delete, Query } from '@nestjs/common';
import { CustomersService } from './customers.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { RequirePermissions } from '../decorators';
@Controller('customers')
@RequirePermissions('customers.read', 'customers.manage', 'proformas.read')
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Post()
  create(@Body() createCustomerDto: CreateCustomerDto) {
    return this.customersService.create(createCustomerDto);
  }

  @Get()
  findAll(
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('search') search?: string,
  ) {
    const skip = (page - 1) * limit;
    const take = limit;
    return this.customersService.findAll(skip, take, search);
  }

@Get('all')
  findAllCustomers(@Query('search') search?: string) {
    return this.customersService.findAllCustomers(search);
  }

  @Get('credit-levels')
  @RequirePermissions('customers.read')
  levels(){return this.customersService.levels()}
  @Post('credit-levels')
  @RequirePermissions('jobs.approve')
  saveLevel(@Body() body:any,@Req() req){return this.customersService.saveLevel(body,req.user)}

  @Get(':id/credit')
  @RequirePermissions('customers.read')
  credit(@Param('id') id:string){return this.customersService.credit(id)}

  @Patch(':id/credit')
  @RequirePermissions('jobs.approve')
  setCredit(@Param('id') id:string,@Body('levelId') limit:number|null,@Req() req){
    return this.customersService.setCredit(id,limit,req.user);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.customersService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateCustomerDto: UpdateCustomerDto) {
    return this.customersService.update(id, updateCustomerDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.customersService.remove(id);
  }
}
