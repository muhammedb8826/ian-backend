import { BadRequestException } from '@nestjs/common';

function calendarDate(value: string | Date): Date {
  const raw = value instanceof Date ? value.toISOString() : value;
  const day = raw?.slice(0, 10);
  const date = new Date(day + 'T00:00:00Z');
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== day
  ) {
    throw new BadRequestException('Valid start and end dates are required');
  }
  return date;
}

export function proformaPeriod(
  start: Date | string,
  end: Date | string,
  original?: Date,
  now = new Date(),
) {
  const issueDate = calendarDate(start);
  const validUntil = calendarDate(end);
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Africa/Nairobi',
  }).format(now);
  const unchanged =
    original && calendarDate(original).getTime() === issueDate.getTime();
  if (!unchanged && issueDate < calendarDate(today)) {
    throw new BadRequestException('Start date cannot be in the past');
  }
  if (validUntil < issueDate) {
    throw new BadRequestException('End date cannot be before the start date');
  }
  return { issueDate, validUntil };
}
