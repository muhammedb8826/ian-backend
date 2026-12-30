import { describe, it, expect } from '@jest/globals';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { apiFailure } from './api-failure';

describe('API errors', () => {
  it('preserves validation messages in a flat response', () => {
    const e = apiFailure(
      new BadRequestException(['Enter a TIN', 'Enter a name']),
      'qa',
    );
    expect(e).toMatchObject({
      statusCode: 400,
      message: 'Enter a TIN Enter a name',
      errors: ['Enter a TIN', 'Enter a name'],
    });
  });
  it('keeps the reason a workflow action was denied', () => {
    expect(
      apiFailure(new ForbiddenException('Only Finance can confirm'), 'qa')
        .message,
    ).toBe('Only Finance can confirm');
  });
  it('does not return SQL or internal exception details', () => {
    const error = Object.assign(new Error('private SQL'), {
      code: 'ER_DUP_ENTRY',
    });
    expect(apiFailure(error, 'qa').statusCode).toBe(409);
    expect(JSON.stringify(apiFailure(error, 'qa'))).not.toContain('private');
    const unknown = apiFailure(new Error('private SQL'), 'qa');
    expect(unknown.message).toContain('Reference qa');
    expect(unknown.message).not.toContain('private');
  });
});
