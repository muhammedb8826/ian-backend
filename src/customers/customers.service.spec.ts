/// <reference types="jest" />

import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CustomersService } from './customers.service';
import { Customer } from '../entities/customer.entity';
import { CustomerType } from '../enums/customer-type.enum';

describe('CustomersService', () => {
  let service: CustomersService;
  const repository = {
    findOne: jest.fn(),
    create: jest.fn((value) => value),
    save: jest.fn(async (value) => ({ id: 'cust-1', ...value })),
    createQueryBuilder: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CustomersService,
        {
          provide: getRepositoryToken(Customer),
          useValue: repository,
        },
      ],
    }).compile();

    service = module.get(CustomersService);
  });

  it.each([CustomerType.WALK_IN, CustomerType.COMPANY])('rejects blank TIN for %s', async customerType => {
    repository.findOne.mockResolvedValue(null);
    await expect(service.create({customerType,company:'Test',fullName:'Test',phone:'0911000000',tin:'  '})).rejects.toThrow('TIN is required');
  });

  it('creates a walk-in customer with required TIN', async () => {
    repository.findOne.mockResolvedValue(null);

    const result = await service.create({
      customerType: CustomerType.WALK_IN,
      fullName: 'Abebe Kebede',
      phone: '0911000001',
      company: 'Should Be Cleared',
      tin: '0012345678',
    });

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        customerType: CustomerType.WALK_IN,
        fullName: 'Abebe Kebede',
        phone: '0911000001',
        company: null,
        tin: '0012345678',
        address: '',
      }),
    );
    expect(result.customerType).toBe(CustomerType.WALK_IN);
  });

  it('requires company name for company customers', async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(
      service.create({
        customerType: CustomerType.COMPANY,
        fullName: 'Sara Contact',
        phone: '0911000002', tin:'0001234567',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates a company customer with company and required TIN', async () => {
    repository.findOne.mockResolvedValue(null);

    await service.create({
      customerType: CustomerType.COMPANY,
      fullName: 'Sara Contact',
      phone: '0911000003',
      company: 'Abay ICT',
      tin: '0001234567',
    });

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        customerType: CustomerType.COMPANY,
        fullName: 'Sara Contact',
        company: 'Abay ICT',
        tin: '0001234567',
      }),
    );
  });

  it('rejects duplicate phone numbers', async () => {
    repository.findOne.mockResolvedValue({ id: 'existing' });

    await expect(
      service.create({
        customerType: CustomerType.WALK_IN,
        fullName: 'Duplicate', tin:'0001234567',
        phone: '0911000001',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
