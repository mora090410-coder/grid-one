import { BOARD_SCAN_PROMPT, parseScannedBoard } from '../../_lib/scanBoard';
import { jsonResponse as json, readJsonObject, requireUser, type PagesFunction } from '../../_lib/http';

import { requestIp, requestRateLimit } from '../../_lib/requestRateLimit';

const IMAGE_LIMIT_MESSAGE = 'Upload a JPG, PNG, or WebP image under 6 MB.';
const MAX_BASE64_IMAGE_CHARS = 8_000_000;
// The image field plus its JSON envelope; anything larger cannot hold a valid image.
const MAX_SCAN_BODY_BYTES = MAX_BASE64_IMAGE_CHARS + 64 * 1024;
// Generous on purpose: reading a large handwritten board photo can take well over
// 30 seconds. The limit only exists so a hung provider call cannot wait forever.
const PROVIDER_TIMEOUT_MS = 90_000;
const PROVIDER_UNAVAILABLE = 'The scan provider is unavailable.';

const matchesImageSignature = (mime: string, encoded: string): boolean => {
  // The route already bounds the payload and checks the base64 alphabet.
  // Check padding and decode a small prefix rather than allocating a second full-size buffer.
  const firstPad = encoded.indexOf('=');
  if (encoded.length < 16 || encoded.length % 4 !== 0) return false;
  if (firstPad !== -1 && (encoded.length - firstPad > 2 || !/^=+$/.test(encoded.slice(firstPad)))) return false;
  const prefix = atob(encoded.slice(0, 16));
  if (mime === 'image/jpeg') return prefix.startsWith('\xff\xd8\xff');
  if (mime === 'image/png') return prefix.startsWith('\x89PNG\r\n\x1a\n');
  return mime === 'image/webp' && prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WEBP';
};

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const user = await requireUser(request, env, { missing: 'Sign in before importing a board.', expired: 'Your session has expired.' });
  if (user instanceof Response) return user;
  if (!user.email || !user.email_confirmed_at) return json({ error: 'Verify your email before importing a board.' }, 403);
  if (!env.GEMINI_API_KEY) return json({ error: 'Paper-board import is not configured.' }, 503);

  const body = await readJsonObject(request, MAX_SCAN_BODY_BYTES, { tooLarge: IMAGE_LIMIT_MESSAGE });
  if (body instanceof Response) return body;
  const match = typeof body.image === 'string'
    ? body.image.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/)
    : null;
  if (!match || match[2].length > MAX_BASE64_IMAGE_CHARS || !matchesImageSignature(match[1], match[2])) {
    return json({ error: IMAGE_LIMIT_MESSAGE }, 400);
  }

  const rate = await requestRateLimit(env, [[`scan:user:${user.id}`, 10], [`scan:ip:${requestIp(request)}`, 20]], 3600);
  if (rate === 'limited') return json({ error: 'Too many board imports. Try again later.' }, 429, { 'Retry-After': '3600' });
  if (rate !== 'allowed') return json({ error: 'Board import is temporarily unavailable.' }, 503);
  const prompt = BOARD_SCAN_PROMPT;
  const model = env.OCR_MODEL || 'gemini-2.5-flash';
  let providerResponse: Response;
  let raw: any;
  try {
    // The key travels in a header, never in a URL that proxies or logs may keep.
    providerResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [
            { text: prompt },
            { inline_data: { mime_type: match[1], data: match[2] } },
          ],
        }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0 },
      }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
    if (!providerResponse.ok) {
      // Do not read or log arbitrary provider diagnostics; they may contain sensitive data.
      await providerResponse.body?.cancel().catch(() => undefined);
      console.error('Scan provider rejected the request:', providerResponse.status);
      return json({ error: PROVIDER_UNAVAILABLE }, 502);
    }
    raw = await providerResponse.json();
  } catch {
    console.error('Scan provider request failed.');
    return json({ error: PROVIDER_UNAVAILABLE }, 502);
  }
  const text = raw?.candidates?.[0]?.content?.parts?.map((part: any) => part.text || '').join('');
  if (!text) return json({ error: 'The scan provider returned no board data.' }, 502);

  try {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return json({ error: 'The scan provider returned invalid JSON.' }, 422); }
    const board = parseScannedBoard(parsed);
    return json({
      board,
      warning: 'Review every imported square before publishing.',
    });
  } catch (error: any) {
    return json({ error: error.message || 'The scan returned an invalid board.' }, 422);
  }
};
