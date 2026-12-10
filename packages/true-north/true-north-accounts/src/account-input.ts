const ALLOWED = new Set(['platform', 'account', 'loginUrl', 'tags', 'passwordHint']);
const FORBIDDEN = new Set([
  'password',
  'passcode',
  'pin',
  'secret',
  'token',
  'credential',
  'recoverycode',
  'privatekey',
  'securityanswer',
]);

/** Normalized metadata fields with explicit omitted-versus-cleared flags. */
export type ParsedAccountInput = {
  platform?: string | undefined;
  account?: string | undefined;
  loginUrl?: string | undefined;
  loginUrlProvided: boolean;
  tags?: string[] | undefined;
  tagsProvided: boolean;
  passwordHint?: string | undefined;
  passwordHintProvided: boolean;
};

/** Account input or a locale-owned validation diagnostic. */
export type ParseResult = { ok: true; value: ParsedAccountInput } | { ok: false; reason: string };

function clean(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Accept only browser-safe HTTP or HTTPS login URLs.
 * @param value - Candidate user-entered login URL.
 * @returns whether the URL parses with an allowed protocol.
 */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch (_error) { // Invalid user-entered URL; validation reports it to the form.
    return false;
  }
}

function readTags(value: unknown): { ok: true; tags: string[] } | { ok: false; reason: string } {
  if (value == null) return { ok: true, tags: [] };
  if (!Array.isArray(value)) return { ok: false, reason: 'accounts.error.tags' };
  if (value.length > 10) return { ok: false, reason: 'accounts.error.tags' };
  const tags: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return { ok: false, reason: 'accounts.error.tags' };
    const tag = item.trim();
    if (!tag || tag.length > 32) return { ok: false, reason: 'accounts.error.tags' };
    if (!tags.includes(tag)) tags.push(tag);
  }
  return { ok: true, tags };
}

function readBody(input: unknown, mode: 'create' | 'update'): ParseResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, reason: 'accounts.error.input' };
  const body = input as Record<string, unknown>;
  for (const key of Object.keys(body)) {
    if (FORBIDDEN.has(key.toLowerCase())) return { ok: false, reason: 'accounts.error.forbidden' };
    if (!ALLOWED.has(key)) return { ok: false, reason: 'accounts.error.unknown' };
  }
  const value: ParsedAccountInput = {
    loginUrlProvided: Object.prototype.hasOwnProperty.call(body, 'loginUrl'),
    tagsProvided: Object.prototype.hasOwnProperty.call(body, 'tags'),
    passwordHintProvided: Object.prototype.hasOwnProperty.call(body, 'passwordHint'),
  };
  if ('platform' in body) {
    const platform = clean(body.platform);
    if (!platform || platform.length > 80) return { ok: false, reason: 'accounts.error.platform' };
    value.platform = platform;
  } else if (mode === 'create') return { ok: false, reason: 'accounts.error.platform' };
  if ('account' in body) {
    const account = clean(body.account);
    if (!account || account.length > 255) return { ok: false, reason: 'accounts.error.account' };
    value.account = account;
  } else if (mode === 'create') return { ok: false, reason: 'accounts.error.account' };
  if ('loginUrl' in body && body.loginUrl != null && clean(body.loginUrl)) {
    const loginUrl = clean(body.loginUrl);
    if (loginUrl.length > 2048 || !isHttpUrl(loginUrl)) return { ok: false, reason: 'accounts.error.url' };
    value.loginUrl = loginUrl;
  }
  if ('tags' in body) {
    const tags = readTags(body.tags);
    if ('reason' in tags) return { ok: false, reason: tags.reason };
    value.tags = tags.tags;
  }
  if (value.passwordHintProvided && body.passwordHint != null && clean(body.passwordHint)) {
    const passwordHint = clean(body.passwordHint);
    if (passwordHint.length > 500) return { ok: false, reason: 'accounts.error.hint' };
    value.passwordHint = passwordHint;
  }
  return { ok: true, value };
}

/**
 * Validate a new entry and reject fields outside the account-directory schema.
 * @param input - Untrusted form or wire input.
 * @returns normalized required metadata or its validation diagnostic.
 */
export function parseCreateAccountInput(input: unknown): ParseResult {
  return readBody(input, 'create');
}

/**
 * Validate an edit while preserving omission of optional fields.
 * @param input - Untrusted partial form or wire input.
 * @returns normalized changed fields or their validation diagnostic.
 */
export function parseUpdateAccountInput(input: unknown): ParseResult {
  return readBody(input, 'update');
}
