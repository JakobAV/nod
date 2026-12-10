import { createHash, randomBytes } from 'node:crypto';

export function authorizeOpenRouter({ redirectUri }: { redirectUri: string }) {
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const url = new URL('https://openrouter.ai/auth');
  url.search = new URLSearchParams({
    callback_url: redirectUri,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    key_label: 'Nod',
  }).toString();
  return { url: url.toString(), state, secret: { state, verifier, redirectUri } };
}
