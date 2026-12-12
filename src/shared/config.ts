// Loads configuration from environment variables (via .env locally).
// Secrets are never hard-coded; production refuses to start without them.
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const env = process.env.NODE_ENV || 'development';
const isProduction = env === 'production';
const isTest = env === 'test';

function required(name: string, fallbackForDev?: string): string {
  const value = process.env[name];
  if (value && value.trim()) return value.trim();
  if (!isProduction && fallbackForDev !== undefined) return fallbackForDev;
  throw new Error(`Missing required environment variable: ${name}`);
}

const databaseUrl = isTest ? process.env.TEST_DATABASE_URL || process.env.DATABASE_URL : process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error('Missing DATABASE_URL (or TEST_DATABASE_URL when NODE_ENV=test). Copy .env.example to .env.');
}

export type EmailTransport = 'ethereal' | 'smtp' | 'capture' | 'disabled';

// Hosts publish the site's own URL, so APP_URL is only needed for a custom domain.
const hostUrl =
  process.env.RENDER_EXTERNAL_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '');

const config = {
  env,
  isProduction,
  isTest,
  port: Number(process.env.PORT) || 3000,
  appUrl: (process.env.APP_URL || hostUrl || 'http://localhost:3000').replace(/\/+$/, ''),
  databaseUrl,
  databaseSsl: /^(1|true|require)$/i.test(process.env.DATABASE_SSL || '') || /sslmode=require/i.test(databaseUrl),
  // Dev fallbacks only exist so tests can run; production must set real secrets.
  sessionSecret: required('SESSION_SECRET', 'dev-only-session-secret-change-me'),
  ticketHmacSecret: required('TICKET_HMAC_SECRET', 'dev-only-ticket-secret-change-me'),
  timeZone: 'Asia/Manila',
  email: {
    transport: (process.env.EMAIL_TRANSPORT || (isTest ? 'capture' : 'ethereal')).toLowerCase() as EmailTransport,
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: /^(1|true)$/i.test(process.env.SMTP_SECURE || ''),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || 'EventPass <no-reply@eventpass.local>',
  },
} as const;

export default config;
