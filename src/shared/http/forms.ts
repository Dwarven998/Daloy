import type { Request, Response } from 'express';
import { isAppError } from '../lib/errors';
import type { FormBody } from '../types';

export function body(req: Request): FormBody {
  return (req.body ?? {}) as FormBody;
}

export function field(req: Request, name: string): string {
  const v = body(req)[name];
  return typeof v === 'string' ? v : '';
}

export function queryString(req: Request, name: string, max = 100): string {
  const v = req.query[name];
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | '' {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : '';
}

export function pageNumber(req: Request): number {
  return Math.max(1, parseInt(String(req.query.page ?? ''), 10) || 1);
}

/** Route param as a string (Express 5 types params as string | string[]). */
export function param(req: Request, name: string): string {
  const v = req.params[name];
  return Array.isArray(v) ? String(v[0]) : String(v ?? '');
}

/**
 * Wraps a form-POST handler so expected business-rule errors (AppError) are
 * shown as a toast on the page the user came from instead of an error page.
 */
export function flashOnError(redirectTo: (req: Request) => string, handler: (req: Request, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await handler(req, res);
    } catch (err) {
      if (!isAppError(err) || err.status === 404) throw err;
      req.flash('danger', err.message);
      res.redirect(303, redirectTo(req));
    }
  };
}

/** A same-site staff URL to return to, from a hidden form field. */
export function backTo(req: Request, fallback: string): string {
  const url = field(req, 'return_to');
  return url.startsWith('/staff/') && !url.startsWith('//') ? url : fallback;
}
