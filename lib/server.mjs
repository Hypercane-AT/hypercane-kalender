import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { createClient } from '@supabase/supabase-js';

export function required(name) {
  const value = process.env[name];
  if (!value) throw new Error('Server configuration incomplete');
  return value;
}

function client(key, jwt) {
  return createClient(required('SUPABASE_URL'), key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: jwt ? { headers: { Authorization: 'Bearer ' + jwt } } : {},
  });
}
export const userClient = jwt => client(required('SUPABASE_PUBLISHABLE_KEY'), jwt);
export const adminClient = () => client(required('SUPABASE_SERVER_KEY'));

function secret() {
  const value = required('APP_SESSION_SECRET');
  if (!/^[\da-f]{64}$/i.test(value)) throw new Error('Strong session secret required');
  return Buffer.from(value, 'hex');
}

export const hmac = (scope, data) => createHmac('sha256', secret()).update(scope + ':' + data).digest('hex');
export function clientKey(request) {
  const ip = request.headers.get('x-forwarded-for')?.trim();
  return hmac('ip', process.env.VERCEL && ip && isIP(ip) ? ip : 'shared');
}

export function seal(payload) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret(), nonce);
  const content = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), content]).toString('base64url');
}

export function open(value) {
  if (!value || value.length > 2000) return null;
  try {
    const bytes = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', secret(), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
  } catch {
    return null;
  }
}

export function matchesCode(input, expected) {
  return /^\d{6,10}$/.test(input) && typeof expected === 'string' &&
    input.length === expected.length && timingSafeEqual(Buffer.from(input), Buffer.from(expected));
}

export function sessionId(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).session_id;
}

export const cookieFlags = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' };
export const cookieNames = { access: 'hc_access', refresh: 'hc_refresh', challenge: 'hc_challenge' };

export function saveSession(response, session) {
  response.cookies.set(cookieNames.access, session.access_token, { ...cookieFlags, maxAge: session.expires_in });
  response.cookies.set(cookieNames.refresh, session.refresh_token, { ...cookieFlags, maxAge: 60 * 60 * 24 * 365 });
  return response;
}

export function expire(response, name) {
  response.cookies.set(name, '', { ...cookieFlags, maxAge: 0 });
  return response;
}
