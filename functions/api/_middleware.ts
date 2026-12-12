import { authenticate, AuthError } from '../_lib/auth';
import { json, HttpError, type Env } from '../_lib/env';

export const onRequest: PagesFunction<Env, string, { email: string }> = async (ctx) => {
  try {
    ctx.data.email = await authenticate(ctx.request, ctx.env);
  } catch (e) {
    if (e instanceof AuthError) return json({ error: e.message }, 403);
    throw e;
  }
  try {
    return await ctx.next();
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...(e.body as object ?? {}) }, e.status);
    console.error(e);
    return json({ error: 'Internal error' }, 500);
  }
};
