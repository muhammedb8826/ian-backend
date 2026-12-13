import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreatePaymentTermDto } from './dto/create-payment-term.dto';
import { UpdatePaymentTermDto } from './dto/update-payment-term.dto';
import { PaymentTerm } from 'src/entities/payment-term.entity';
import {
  CreditTerm,
  CREDIT_TERM_LABELS,
  CREDIT_TERM_REQUIRED_PERCENT,
} from 'src/enums/credit-term.enum';
import {
  creditTermFromLegacyForcePayment,
  normalizeCreditTerm,
  paidPercentOfGrandTotal,
  requiredPercentForCreditTerm,
} from 'src/common/credit-term.util';

@Injectable()
export class PaymentTermsService {
  constructor(
    @InjectRepository(PaymentTerm)
    private readonly paymentTermRepository: Repository<PaymentTerm>,
  ) {}

  private resolveCreditTerm(
    dto: {
      creditTerm?: CreditTerm | string;
      forcePayment?: boolean;
    },
    fallback: CreditTerm = CreditTerm.FULL_PAYMENT,
  ): CreditTerm {
    if (dto.creditTerm) {
      return normalizeCreditTerm(dto.creditTerm);
    }
    const fromForce = creditTermFromLegacyForcePayment(dto.forcePayment);
    if (fromForce) return fromForce;
    return fallback;
  }

  async create(createPaymentTermDto: CreatePaymentTermDto) {
    const creditTerm = this.resolveCreditTerm(createPaymentTermDto);
    const paymentTerm = this.paymentTermRepository.create({
      totalAmount: createPaymentTermDto.totalAmount,
      remainingAmount: createPaymentTermDto.remainingAmount,
      creditTerm,
      forcePayment: creditTerm === CreditTerm.FULL_PAYMENT,
      status: createPaymentTermDto.status,
      orderId: createPaymentTermDto.orderId,
    });

    return await this.paymentTermRepository.save(paymentTerm);
  }

  async findAll() {
    return await this.paymentTermRepository.find({
      relations: ['transactions'],
    });
  }

  async findOne(id: string) {
    return await this.paymentTermRepository.findOne({
      where: { id },
      relations: ['transactions'],
    });
  }

  async update(id: string, updatePaymentTermDto: UpdatePaymentTermDto) {
    const existing = await this.paymentTermRepository.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Payment term ${id} not found`);
    }

    const shouldUpdateCredit =
      updatePaymentTermDto.creditTerm != null ||
      updatePaymentTermDto.forcePayment === true;

    const creditTerm = shouldUpdateCredit
      ? this.resolveCreditTerm(updatePaymentTermDto, existing.creditTerm)
      : existing.creditTerm;

    await this.paymentTermRepository.update(id, {
      ...(updatePaymentTermDto.totalAmount != null
        ? { totalAmount: updatePaymentTermDto.totalAmount }
        : {}),
      ...(updatePaymentTermDto.remainingAmount != null
        ? { remainingAmount: updatePaymentTermDto.remainingAmount }
        : {}),
      ...(updatePaymentTermDto.status != null
        ? { status: updatePaymentTermDto.status }
        : {}),
      ...(updatePaymentTermDto.orderId != null
        ? { orderId: updatePaymentTermDto.orderId }
        : {}),
      creditTerm,
      forcePayment: creditTerm === CreditTerm.FULL_PAYMENT,
    });

    return await this.paymentTermRepository.findOne({
      where: { id },
      relations: ['transactions', 'order', 'order.customer'],
    });
  }

  async remove(id: string) {
    const paymentTerm = await this.paymentTermRepository.findOne({
      where: { id },
    });

    if (!paymentTerm) {
      throw new NotFoundException('Payment term not found');
    }

    return await this.paymentTermRepository.remove(paymentTerm);
  }

  /** Static catalog of credit terms + customer defaults for the Credit module UI. */
  getCreditCatalog() {
    return {
      terms: Object.values(CreditTerm).map((value) => ({
        value,
        label: CREDIT_TERM_LABELS[value],
        requiredPercent: CREDIT_TERM_REQUIRED_PERCENT[value],
      })),
      defaults: {
        walk_in: CreditTerm.FULL_PAYMENT,
        company: CreditTerm.ADVANCE_50,
      },
      gates: {
        design: 'Paid % of grand total must meet the term threshold before design/status advance',
        delivery:
          'Only full credit allows delivery with an outstanding balance. Finance must confirm every delivery.',
      },
    };
  }

  /**
   * Open credit/payment jobs for management: paid %, remaining, credit term.
   */
  async getCreditJobs(opts: {
    skip?: number;
    take?: number;
    creditTerm?: string;
    search?: string;
    balance?: string;
  }) {
    const skip = Number(opts.skip) || 0;
    const take = Math.min(Number(opts.take) || 20, 100);

    const qb = this.paymentTermRepository
      .createQueryBuilder('pt')
      .leftJoinAndSelect('pt.order', 'ord')
      .leftJoinAndSelect('ord.customer', 'customer')
      .orderBy('pt.updatedAt', 'DESC')
      .skip(skip)
      .take(take);

    if(opts.balance==='open'||opts.balance==='settled'){
      qb.andWhere('ord.adminApproval = true').andWhere('pt.creditTerm = :credit',{credit:CreditTerm.FULL_CREDIT})
        .andWhere(opts.balance==='open'?'pt.remainingAmount > 0':'pt.remainingAmount = 0');
    }
    if (opts.creditTerm) {
      qb.andWhere('pt.creditTerm = :creditTerm', {
        creditTerm: normalizeCreditTerm(opts.creditTerm),
      });
    }

    if (opts.search) {
      qb.andWhere(
        '(ord.series LIKE :search OR customer.fullName LIKE :search OR customer.company LIKE :search OR customer.phone LIKE :search)',
        { search: `%${opts.search}%` },
      );
    }

    const [rows, total] = await qb.getManyAndCount();

    const jobs = rows.map((pt) => {
      const paid = Number(pt.totalAmount) || 0;
      const remaining = Number(pt.remainingAmount) || 0;
      const grandTotal =
        Number(pt.order?.grandTotal) || paid + remaining || 0;
      const creditTerm = normalizeCreditTerm(pt.creditTerm);
      const paidPercent = paidPercentOfGrandTotal(paid, grandTotal);
      const requiredPercent = requiredPercentForCreditTerm(creditTerm);

      return {
        paymentTermId: pt.id,
        orderId: pt.orderId,
        series: pt.order?.series,
        orderStatus: pt.order?.status,
        customerId: pt.order?.customerId,
        customerName:
          pt.order?.customer?.company ||
          pt.order?.customer?.fullName ||
          null,
        customerType: pt.order?.customer?.customerType || null,
        creditTerm,
        creditLabel: CREDIT_TERM_LABELS[creditTerm],
        paidAmount: paid,
        remainingAmount: remaining,
        grandTotal,
        paidPercent: Number(paidPercent.toFixed(2)),
        requiredPercent,
        designGateMet: paidPercent + 1e-9 >= requiredPercent,
        paymentStatus: pt.status,
        updatedAt: pt.updatedAt,
      };
    });

    return { jobs, total, catalog: this.getCreditCatalog() };
  }
}
