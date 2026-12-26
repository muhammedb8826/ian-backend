import {saveLevel,approveCredit,creditSummary} from './credit';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { Customer } from 'src/entities/customer.entity';
import { CustomerType } from 'src/enums/customer-type.enum';

@Injectable()
export class CustomersService {
  constructor(
    @InjectRepository(Customer)
    private customerRepository: Repository<Customer>,
  ) {}

  levels(){return this.customerRepository.query('SELECT id,name,amount AS creditLimit,blocked FROM credit_levels ORDER BY amount,name')}
  saveLevel(body:Parameters<typeof saveLevel>[1],actor:Parameters<typeof saveLevel>[2]){return saveLevel(this.customerRepository.manager,body,actor)}
  credit(id:string){return creditSummary(this.customerRepository.manager,id)}
  setCredit(id:string,amount:number,user:{id:string;roles:string}){
    return this.customerRepository.manager.transaction('READ COMMITTED',m=>approveCredit(m,id,amount,user));
  }

  async create(createCustomerDto: CreateCustomerDto) {
    const payload = this.normalizeCustomerPayload(createCustomerDto);

    const existingCustomerByPhone = await this.customerRepository.findOne({
      where: { phone: payload.phone },
    });

    if (existingCustomerByPhone) {
      throw new ConflictException(
        'Customer with this phone number already exists',
      );
    }

    const customer = this.customerRepository.create(payload);
    return await this.customerRepository.save(customer);
  }

  async findAll(skip: number, take: number, search?: string) {
    const queryBuilder = this.customerRepository
      .createQueryBuilder('customer')
      .orderBy('customer.createdAt', 'DESC')
      .skip(Number(skip))
      .take(Number(take));

    this.applySearch(queryBuilder, search);

    const [customers, total] = await queryBuilder.getManyAndCount();
    return { customers, total };
  }

  async findAllCustomers(search?: string) {
    const queryBuilder = this.customerRepository
      .createQueryBuilder('customer')
      .orderBy('customer.createdAt', 'DESC');

    this.applySearch(queryBuilder, search);

    return queryBuilder.getMany();
  }

  async findOne(id: string) {
    const customer = await this.customerRepository.findOne({
      where: { id },
    });

    if (!customer) {
      throw new NotFoundException(`Customer with ID ${id} not found`);
    }

    return customer;
  }

  async update(id: string, updateCustomerDto: UpdateCustomerDto) {
    const customer = await this.customerRepository.findOne({ where: { id } });
    if (!customer) {
      throw new NotFoundException(`Customer with ID ${id} not found`);
    }

    const merged = {
      customerType: updateCustomerDto.customerType ?? customer.customerType,
      fullName: updateCustomerDto.fullName ?? customer.fullName,
      email:
        updateCustomerDto.email !== undefined
          ? updateCustomerDto.email
          : customer.email,
      phone: updateCustomerDto.phone ?? customer.phone,
      company:
        updateCustomerDto.company !== undefined
          ? updateCustomerDto.company
          : customer.company,
      tin:
        updateCustomerDto.tin !== undefined
          ? updateCustomerDto.tin
          : customer.tin,
      address:
        updateCustomerDto.address !== undefined
          ? updateCustomerDto.address
          : customer.address,
      description:
        updateCustomerDto.description !== undefined
          ? updateCustomerDto.description
          : customer.description,
    };

    const payload = this.normalizeCustomerPayload(merged);

    if (payload.phone !== customer.phone) {
      const existingCustomerByPhone = await this.customerRepository.findOne({
        where: { phone: payload.phone },
      });

      if (existingCustomerByPhone && existingCustomerByPhone.id !== id) {
        throw new ConflictException(
          'Customer with this phone number already exists',
        );
      }
    }

    await this.customerRepository.update(id, payload);
    return this.customerRepository.findOne({ where: { id } });
  }

  async remove(id: string) {
    const customer = await this.customerRepository.findOne({ where: { id } });
    if (!customer) {
      throw new NotFoundException(`Customer with ID ${id} not found`);
    }
    return this.customerRepository.remove(customer);
  }

  private applySearch(
    queryBuilder: ReturnType<Repository<Customer>['createQueryBuilder']>,
    search?: string,
  ) {
    if (!search?.trim()) {
      return;
    }

    queryBuilder.andWhere(
      `(
        LOWER(customer.fullName) LIKE LOWER(:search)
        OR LOWER(IFNULL(customer.email, '')) LIKE LOWER(:search)
        OR LOWER(customer.phone) LIKE LOWER(:search)
        OR LOWER(IFNULL(customer.company, '')) LIKE LOWER(:search)
        OR LOWER(IFNULL(customer.tin, '')) LIKE LOWER(:search)
      )`,
      { search: `%${search.trim()}%` },
    );
  }

  private normalizeCustomerPayload(input: {
    customerType?: CustomerType;
    fullName: string;
    email?: string | null;
    phone: string;
    company?: string | null;
    tin?: string | null;
    address?: string | null;
    description?: string | null;
  }) {
    const customerType = input.customerType ?? CustomerType.WALK_IN;
    const fullName = input.fullName?.trim();
    const phone = input.phone?.trim();

    if (!fullName) {
      throw new BadRequestException('Full name is required');
    }

    if (!phone) {
      throw new BadRequestException('Phone number is required');
    }

    const tin = typeof input.tin === 'string' ? input.tin.trim() : '';
    if (!tin) throw new BadRequestException('TIN is required for all customers');

    const email = input.email?.trim() || null;
    // Legacy schema has address as NOT NULL — use empty string when omitted.
    const address = input.address?.trim() || '';
    const description = input.description?.trim() || null;

    if (customerType === CustomerType.COMPANY) {
      const company = input.company?.trim();
      if (!company) {
        throw new BadRequestException(
          'Company name is required for company customers',
        );
      }

      return {
        customerType,
        fullName,
        phone,
        email,
        company,
        tin,
        address,
        description,
      };
    }

    return {
      customerType: CustomerType.WALK_IN,
      fullName,
      phone,
      email,
      company: null,
      tin,
      address,
      description,
    };
  }
}
