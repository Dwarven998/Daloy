import type { FieldErrors } from '../types';

/** An expected, user-facing business-rule failure (its message is shown as-is). */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: FieldErrors;
  readonly expose = true;

  constructor(message: string, { status = 400, code = 'APP_ERROR', fields }: { status?: number; code?: string; fields?: FieldErrors } = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Not found') {
    super(message, { status: 404, code: 'NOT_FOUND' });
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

/** Postgres unique_violation, optionally on a specific constraint/index. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as { code?: string; constraint?: string } | null;
  return Boolean(e && e.code === '23505' && (!constraint || e.constraint === constraint));
}
