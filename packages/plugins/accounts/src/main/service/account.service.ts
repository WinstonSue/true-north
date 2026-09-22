import type { AccountEntryDetailVo, AccountEntryFilterOptionsVo, AccountEntryFilterVo, AccountEntryListVo } from '@true-north/vo';
import { parseCreateAccountInput, parseUpdateAccountInput } from './account-input.ts';
import { applyUpdate, filterOptions, queryAccounts, toDetail, type AccountRow } from './account-rules.ts';
import { AccountEntry } from './account-entry.entity.ts';
import { store } from '../storage.ts';

const SUMMARY = ['entry.id', 'entry.platform', 'entry.account', 'entry.loginUrl', 'entry.tags', 'entry.createdAt', 'entry.updatedAt'];

function asText(value?: Date | string | null) {
  if (!value) return new Date(0).toISOString();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function toRow(entity: AccountEntry, hint?: string | null): AccountRow {
  return {
    id: entity.id,
    platform: entity.platform,
    account: entity.account,
    loginUrl: entity.loginUrl || undefined,
    tags: entity.tags || [],
    passwordHint: hint || undefined,
    createdAt: asText(entity.createdAt),
    updatedAt: asText(entity.updatedAt),
  };
}

function repo() {
  return store().getRepository(AccountEntry);
}

export class AccountService {
  async list(filter?: AccountEntryFilterVo): Promise<AccountEntryListVo> {
    const rows = await repo().createQueryBuilder('entry').select(SUMMARY).getMany();
    return queryAccounts(rows.map((row) => toRow(row)), filter);
  }

  async options(): Promise<AccountEntryFilterOptionsVo> {
    const rows = await repo().createQueryBuilder('entry').select(['entry.platform', 'entry.tags']).getMany();
    return filterOptions(rows.map((row) => toRow(row)));
  }

  async detail(id: string): Promise<AccountEntryDetailVo> {
    const row = await repo()
      .createQueryBuilder('entry')
      .select([...SUMMARY, 'entry.passwordHint'])
      .where('entry.id = :id', { id })
      .getOne();
    if (!row) throw new Error('accounts.error.missing');
    return toDetail(toRow(row, row.passwordHint));
  }

  async create(input: unknown): Promise<AccountEntryDetailVo> {
    const parsed = parseCreateAccountInput(input);
    if ('reason' in parsed) throw new Error(parsed.reason);
    const saved = await repo().save(
      repo().create({
        platform: parsed.value.platform,
        account: parsed.value.account,
        loginUrl: parsed.value.loginUrl ?? null,
        tags: parsed.value.tags || [],
        passwordHint: parsed.value.passwordHint ?? null,
      }),
    );
    return toDetail(toRow(saved, parsed.value.passwordHint));
  }

  async update(id: string, input: unknown): Promise<AccountEntryDetailVo> {
    const parsed = parseUpdateAccountInput(input);
    if ('reason' in parsed) throw new Error(parsed.reason);
    const current = await repo()
      .createQueryBuilder('entry')
      .select([...SUMMARY, 'entry.passwordHint'])
      .where('entry.id = :id', { id })
      .getOne();
    if (!current) throw new Error('accounts.error.missing');
    const next = applyUpdate(toRow(current, current.passwordHint), parsed.value, new Date().toISOString());
    current.platform = next.platform;
    current.account = next.account;
    current.loginUrl = next.loginUrl ?? null;
    current.tags = next.tags;
    current.passwordHint = next.passwordHint ?? null;
    const saved = await repo().save(current);
    return toDetail(toRow(saved, next.passwordHint));
  }

  async delete(id: string): Promise<boolean> {
    const current = await repo().findOneBy({ id });
    if (!current) return false;
    await repo().softDelete(id);
    return true;
  }
}

export const accountService = new AccountService();
