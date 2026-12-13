import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
} from '@nestjs/common';
import { PaymentTermsService } from './payment-terms.service';
import { CreatePaymentTermDto } from './dto/create-payment-term.dto';
import { UpdatePaymentTermDto } from './dto/update-payment-term.dto';
import { RequirePermissions } from '../decorators';
@Controller('payment-terms')
@RequirePermissions(
  'reports.read',
  'expenses.read',
  'expenses.manage',
  'commissions.read',
  'payments.manage',
  'orders.create',
  'orders.update',
)
export class PaymentTermsController {
  constructor(private readonly paymentTermsService: PaymentTermsService) {}


  @Get()
  findAll() {
    return this.paymentTermsService.findAll();
  }

  /** Credit module catalog (terms + defaults). Must be before :id. */
  @Get('credit/catalog')
  creditCatalog() {
    return this.paymentTermsService.getCreditCatalog();
  }

  /** Credit module: open jobs with paid% vs required threshold. */
  @RequirePermissions('settings.manage','payments.manage','jobs.payment','jobs.release','jobs.confirm')
  @Get('credit/jobs')
  creditJobs(
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('creditTerm') creditTerm?: string,
    @Query('search') search?: string,
    @Query('balance') balance?: string,
  ) {
    const skip = (Number(page) - 1) * Number(limit);
    return this.paymentTermsService.getCreditJobs({
      skip,
      take: Number(limit),
      balance, creditTerm,
      search,
    });
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.paymentTermsService.findOne(id);
  }


}
