import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Request, Response } from 'express';
import { EntityNotFoundError } from 'typeorm';

const databaseErrors: Record<string, [number, string]> = {
  ER_DUP_ENTRY: [
    409,
    'A record with these unique details already exists. Check the name, number or reference.',
  ],
  ER_NO_REFERENCED_ROW_2: [
    409,
    'A selected record no longer exists. Refresh and select it again.',
  ],
  ER_ROW_IS_REFERENCED_2: [
    409,
    'This record is in use. Remove its links before deleting it.',
  ],
  ER_DATA_TOO_LONG: [
    400,
    'One of the values is too long. Shorten it and try again.',
  ],
  ER_LOCK_WAIT_TIMEOUT: [
    409,
    'Another update is in progress. Refresh before trying again.',
  ],
  ER_LOCK_DEADLOCK: [
    409,
    'Another user updated this record at the same time. Refresh and try again.',
  ],
  ECONNREFUSED: [503, 'The database is unavailable. Please try again later.'],
  ER_BAD_FIELD_ERROR: [
    500,
    'The database needs an update. Ask your administrator to check pending migrations.',
  ],
  ER_NO_DEFAULT_FOR_FIELD: [
    500,
    'The database requires a missing field. Ask your administrator to check the form and database setup.',
  ],
};

function messages(value: unknown): string[] {
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (Array.isArray(value)) return value.flatMap(messages);
  if (value && typeof value === 'object' && 'message' in value)
    return messages(value.message);
  return [];
}

export function apiFailure(error: unknown, requestId: string) {
  const code =
    error instanceof Error && 'code' in error ? String(error.code) : '';
  const mapped = Object.prototype.hasOwnProperty.call(databaseErrors, code)
    ? databaseErrors[code]
    : undefined;
  const http = error instanceof HttpException ? error : undefined;
  const statusCode =
    http?.getStatus() ??
    mapped?.[0] ??
    (error instanceof EntityNotFoundError ? 404 : 500);
  const errors = http && statusCode < 500 ? messages(http.getResponse()) : [];
  const detail =
    errors.join(' ') ||
    mapped?.[1] ||
    (statusCode === 404
      ? 'The requested record could not be found. Refresh the page.'
      : 'The request could not be completed. Refresh to check whether your changes were saved.');
  const message =
    statusCode >= 500 ? detail + ' Reference ' + requestId : detail;
  return { statusCode, message, errors, requestId };
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('API');
  catch(error: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const failure = apiFailure(error, randomUUID());
    if (failure.statusCode >= 500) {
      this.logger.error(
        [
          failure.requestId,
          request.method,
          request.path,
          error instanceof Error ? error.name : 'Unexpected failure',
          error instanceof Error && 'code' in error ? error.code : '',
          error instanceof Error
            ? error.stack
                ?.split('\n')
                .filter((s) => /^\s+at /.test(s))
                .slice(0, 6)
                .join('\n')
            : '',
        ].join(' '),
      );
    }
    if (!response.headersSent)
      response.status(failure.statusCode).json({
        ...failure,
        timestamp: new Date().toISOString(),
        path: request.path,
      });
  }
}
