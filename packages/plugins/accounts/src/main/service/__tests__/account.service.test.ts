import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCreateAccountInput, parseUpdateAccountInput } from '../account-input.ts';
import { applyCreate, applyUpdate, queryAccounts, toDetail, toSummary, type AccountRow } from '../account-rules.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

function reason(result: { ok: boolean; reason?: string }) {
  return result.ok ? undefined : result.reason;
}

test('create trims values and normalizes empty hint and url', () => {
  const parsed = parseCreateAccountInput({
    platform: '  邮箱 ',
    account: '  Me@Example.com ',
    loginUrl: '   ',
    tags: [' 家 ', '家', '工作'],
    passwordHint: '  ',
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.platform, '邮箱');
  assert.equal(parsed.value.account, 'Me@Example.com');
  assert.equal(parsed.value.loginUrl, undefined);
  assert.deepEqual(parsed.value.tags, ['家', '工作']);
  assert.equal(parsed.value.passwordHint, undefined);
});

test('update can omit the hint and can clear it explicitly', () => {
  const keep = parseUpdateAccountInput({ platform: ' 银行 ' });
  assert.equal(keep.ok, true);
  if (!keep.ok) return;
  assert.equal(keep.value.passwordHintProvided, false);
  const clear = parseUpdateAccountInput({ passwordHint: '  ' });
  assert.equal(clear.ok, true);
  if (!clear.ok) return;
  assert.equal(clear.value.passwordHintProvided, true);
  assert.equal(clear.value.passwordHint, undefined);
});

test('unknown and credential fields are rejected, while passwordHint is allowed', () => {
  assert.equal(reason(parseCreateAccountInput({ platform: 'a', account: 'b', extra: 1 })), 'accounts.error.unknown');
  for (const key of ['password', 'passcode', 'pin', 'secret', 'token', 'credential', 'recoveryCode', 'privateKey', 'securityAnswer']) {
    assert.equal(reason(parseCreateAccountInput({ platform: 'a', account: 'b', [key]: 'nope' })), 'accounts.error.forbidden');
  }
  assert.equal(parseCreateAccountInput({ platform: 'a', account: 'b', passwordHint: '用备用邮箱找回' }).ok, true);
});

test('url protocol, length, and tag shape are checked', () => {
  assert.equal(reason(parseCreateAccountInput({ platform: 'a', account: 'b', loginUrl: 'javascript:alert(1)' })), 'accounts.error.url');
  assert.equal(parseCreateAccountInput({ platform: 'a', account: 'b', loginUrl: 'https://example.com/login' }).ok, true);
  assert.equal(reason(parseCreateAccountInput({ platform: 'a', account: 'b', tags: ['ok', 1] })), 'accounts.error.tags');
  assert.equal(reason(parseCreateAccountInput({ platform: 'a', account: 'b', tags: Array.from({ length: 11 }, (_, index) => `t${index}`) })), 'accounts.error.tags');
});

test('summaries never include a stored hint, and detail does', () => {
  const row: AccountRow = {
    id: 'a1',
    platform: '邮箱',
    account: 'me@example.com',
    tags: ['家'],
    passwordHint: 'HINT-SECRET-VALUE',
    createdAt: '2026-09-22T00:00:00.000Z',
    updatedAt: '2026-09-22T00:00:00.000Z',
  };
  const summary = toSummary(row);
  assert.equal('passwordHint' in summary, false);
  assert.equal(JSON.stringify(summary).includes('HINT-SECRET-VALUE'), false);
  assert.equal(toDetail(row).passwordHint, 'HINT-SECRET-VALUE');
});

test('search, filters, paging, and sort ignore the hint and allow duplicate accounts', () => {
  const older = applyCreate(
    { platform: '邮箱', account: 'old@example.com', tags: ['家'], passwordHint: '线索甲', passwordHintProvided: true, loginUrlProvided: false, tagsProvided: true },
    'old',
    '2026-09-01T00:00:00.000Z',
  );
  const newer = applyCreate(
    { platform: '邮箱', account: 'new@example.com', tags: ['工作'], passwordHint: '线索乙', passwordHintProvided: true, loginUrlProvided: true, loginUrl: 'https://mail.example', tagsProvided: true },
    'new',
    '2026-09-02T00:00:00.000Z',
  );
  const listed = queryAccounts([older, newer], { keyword: '线索', page: 1, pageSize: 20 });
  assert.equal(listed.total, 0);
  const samePlatform = queryAccounts([older, newer], { platform: '邮箱' });
  assert.deepEqual(samePlatform.list.map((item) => item.id), ['new', 'old']);
  const tagged = queryAccounts([older, newer], { tag: '家' });
  assert.equal(tagged.list[0]?.account, 'old@example.com');
  const page = queryAccounts([older, newer], { page: 2, pageSize: 1 });
  assert.equal(page.list[0]?.id, 'old');
});

test('metadata updates do not replace an unread hint', () => {
  const current = applyCreate(
    { platform: '银行', account: '6222', tags: [], passwordHint: '看纸质备忘', passwordHintProvided: true, loginUrlProvided: false, tagsProvided: false },
    'bank',
    '2026-09-01T00:00:00.000Z',
  );
  const parsed = parseUpdateAccountInput({ account: '622200' });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const next = applyUpdate(current, parsed.value, '2026-09-03T00:00:00.000Z');
  assert.equal(next.account, '622200');
  assert.equal(next.passwordHint, '看纸质备忘');
  const cleared = parseUpdateAccountInput({ passwordHint: '' });
  if (!cleared.ok) return;
  assert.equal(applyUpdate(next, cleared.value, '2026-09-04T00:00:00.000Z').passwordHint, undefined);
});

test('accounts stays a local directory without resources, AI, workflow, or openResource', () => {
  const manifest = readFileSync(join(root, 'src/manifest.ts'), 'utf8');
  const renderer = readFileSync(join(root, 'src/renderer/index.tsx'), 'utf8');
  assert.match(manifest, /ipc: \{ entries: \{\} \}/);
  assert.doesNotMatch(manifest, /resources:/);
  assert.doesNotMatch(manifest, /workflow:/);
  assert.doesNotMatch(manifest, /ai:/);
  assert.doesNotMatch(renderer, /openResource/);
  assert.doesNotMatch(readFileSync(join(root, 'src/main/contribution.ts'), 'utf8'), /@true-north\/web-service/);
});
