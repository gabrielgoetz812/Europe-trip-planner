import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Env } from './env';

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

/**
 * Validates the Cloudflare Access JWT (Cf-Access-Jwt-Assertion header) so the API can't be
 * reached around Access. Returns the signed-in user's email.
 * Docs: https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
 */
export async function authenticate(request: Request, env: Env): Promise<string> {
  const url = new URL(request.url);
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (env.DEV_USER_EMAIL && isLocal) return env.DEV_USER_EMAIL;

  // Production (<project>.pages.dev) and preview (*.<project>.pages.dev) are separate Access apps with their own AUD tags.
  const audience = [env.ACCESS_AUD_PROD, env.ACCESS_AUD_PREVIEW, ...(env.ACCESS_AUD ?? '').split(',')].map((s) => (s ?? '').trim()).filter(Boolean);
  if (!env.ACCESS_TEAM_DOMAIN || !audience.length) throw new AuthError('Access is not configured on the server');
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) throw new AuthError('Missing Access token');
  const team = env.ACCESS_TEAM_DOMAIN.replace(/^https?:\/\//, '').replace(/\/$/, '');
  let jwks = jwksCache.get(team);
  if (!jwks) { jwks = createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`)); jwksCache.set(team, jwks); }
  let payload;
  try {
    ({ payload } = await jwtVerify(token, jwks, { issuer: `https://${team}`, audience }));
  } catch (e) {
    throw new AuthError('Invalid Access token');
  }
  const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
  if (!email) throw new AuthError('Access token has no email');
  if (env.ALLOWED_EMAILS) {
    const allowed = env.ALLOWED_EMAILS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!allowed.includes(email)) throw new AuthError('Not on the allowlist');
  }
  return email;
}

export class AuthError extends Error {}
