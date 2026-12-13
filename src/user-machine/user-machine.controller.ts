import { AssignMachineDto } from './dto/AssignMachineDto.dto';
import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { UserMachineService } from './user-machine.service';
import { RequirePermissions } from '../decorators';

@Controller('user-machine')
export class UserMachineController {
  constructor(private readonly userMachineService: UserMachineService) {}

  @RequirePermissions('settings.manage')
  @Post()
  async assignMachineToUser(@Body() assignMachineDto: AssignMachineDto) {
    return this.userMachineService.assignMachineToUser(
      assignMachineDto.userId,
      assignMachineDto.machineId,
    );
  }

  /** Operators/designers need this to filter their job queue — not admin-only. */
  @RequirePermissions(
    'settings.manage',
    'machines.read',
    'operator_stock.read',
    'orders.read',
    'jobs.progress',
    'jobs.designProgress',
  )
  @Get()
  findAll(@Query('page') page: number = 1, @Query('limit') limit: number = 10, @Query('search') search?: string) {
    const skip = (page - 1) * limit;
    const take = limit;
    return this.userMachineService.getUserMachines(skip, take, search);
  }

  @RequirePermissions('settings.manage', 'machines.read', 'operator_stock.read', 'orders.read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.userMachineService.getUserMachineById(id);
  }

  @RequirePermissions('settings.manage')
  @Put(':id')
  update(@Param('id') id: string, @Body() updateMachineDto: { machineId: string[] }) {
    return this.userMachineService.updateUserMachine(id, updateMachineDto.machineId);
  }

  @RequirePermissions('settings.manage')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.userMachineService.deleteUserMachine(id);
  }
}
