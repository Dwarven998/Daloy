// Type augmentations for Express and express-session used by this app.
import 'express-session';
import type { StaffUser } from './types';

export type FlashType = 'success' | 'info' | 'warning' | 'danger';

export interface RenderOptions {
  layout?: 'public' | 'staff' | 'bare';
}

declare module 'express-session' {
  interface SessionData {
    staffId?: number;
    csrfToken?: string;
    returnTo?: string;
    flash?: { type: FlashType; message: string }[];
    lastEmail?: { token: string; status: string };
  }
}

declare global {
  namespace Express {
    interface Request {
      /** The signed-in staff user (loaded fresh from the DB each request). */
      user?: StaffUser;
      flash(type: FlashType, message: string): void;
    }
    interface Response {
      /** Renders `view` inside a layout (public / staff / bare). */
      renderPage(view: string, locals?: Record<string, unknown>, options?: RenderOptions): void;
    }
  }
}
