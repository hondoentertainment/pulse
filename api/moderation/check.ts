/**
 * POST /api/moderation/check
 *
 * Authenticated content-moderation endpoint. Returns whether a piece of
 * user-generated content may be submitted, plus the reasons and a severity.
 *
 * Client code calls this via `src/lib/moderation-client.ts` before sending
 * the real write request. The write endpoints themselves (e.g.
 * `api/pulses/create.ts`) call `checkContent` directly so a malicious client
 * cannot skip this gate by omitting the pre-check.
 */

import {
  handlePreflight,
  methodNotAllowed,
  ok,
  fail,
  type RequestLike,
  type ResponseLike,
} from '../_lib/http.js';
import { requireAuth } from '../_lib/auth.js';
import { consume } from '../_lib/rate-limit.js';
import { asEnum, isPlainObject } from '../_lib/validate.js';
import { checkContent, type ContentKind } from '../_lib/moderation.js';

const CONTENT_KINDS = ['pulse', 'comment', 'profile_bio', 'venue_description'] as const;

export default async function handler(req: RequestLike, res: ResponseLike): Promise<void> {
  if (handlePreflight(req, res)) return;

  if (req.method !== 'POST') {
    methodNotAllowed(res, ['POST']);
    return;
  }

  const auth = requireAuth(req);
  if (!auth.ok) {
    fail(res, auth.status, auth.code, auth.message);
    return;
  }

  const rl = await consume(auth.context.token, 'moderation_check');
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(Math.ceil(rl.retryAfterMs / 1000)));
    fail(res, 429, 'rate_limited', 'Too many moderation checks', {
      retryAfterMs: rl.retryAfterMs,
      limit: rl.limit,
    });
    return;
  }

  if (!isPlainObject(req.body)) {
    fail(res, 400, 'invalid_body', 'Request body must be a JSON object');
    return;
  }

  const rawContent = req.body.content;
  if (typeof rawContent !== 'string' || rawContent.length > 4000) {
    fail(res, 400, 'invalid_input', 'content must be a string up to 4000 characters');
    return;
  }

  const kind = asEnum(req.body.kind, CONTENT_KINDS) as ContentKind | null;
  if (!kind) {
    fail(res, 400, 'invalid_input', `kind must be one of: ${CONTENT_KINDS.join(', ')}`);
    return;
  }

  const result = checkContent({ content: rawContent, kind });

  res.setHeader('X-RateLimit-Limit', String(rl.limit));
  res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
  ok(res, result, 200);
}
