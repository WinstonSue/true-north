import type {
  AccountEntryDetailVo,
  AccountEntryFilterOptionsVo,
  AccountEntryFilterVo,
  AccountEntryListVo,
  AccountEntrySummaryVo,
} from '@true-north/vo';
import type { ParsedAccountInput } from './account-input.ts';

export type AccountRow = {
  id: string;
  platform: string;
  account: string;
  loginUrl?: string;
  tags: string[];
  passwordHint?: string;
  createdAt: string;
  updatedAt: string;
};

export function toSummary(row: AccountRow): AccountEntrySummaryVo {
  return {
    id: row.id,
    platform: row.platform,
    account: row.account,
    loginUrl: row.loginUrl,
    tags: [...row.tags],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toDetail(row: AccountRow): AccountEntryDetailVo {
  return {
    ...toSummary(row),
    passwordHint: row.passwordHint,
  };
}

function pageSizeOf(value?: number) {
  const size = Number(value || 20);
  if (!Number.isFinite(size) || size < 1) return 20;
  return Math.min(100, Math.floor(size));
}

export function queryAccounts(rows: AccountRow[], filter: AccountEntryFilterVo = {}): AccountEntryListVo {
  const keyword = filter.keyword?.trim().toLowerCase();
  const platform = filter.platform?.trim();
  const tag = filter.tag?.trim();
  const matched = rows.filter((row) => {
    if (platform && row.platform !== platform) return false;
    if (tag && !row.tags.includes(tag)) return false;
    if (!keyword) return true;
    return row.platform.toLowerCase().includes(keyword) || row.account.toLowerCase().includes(keyword);
  });
  matched.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id));
  const pageSize = pageSizeOf(filter.pageSize);
  const page = Math.max(1, Math.floor(Number(filter.page || 1)));
  const start = (page - 1) * pageSize;
  return {
    list: matched.slice(start, start + pageSize).map(toSummary),
    total: matched.length,
    page,
    pageSize,
  };
}

export function filterOptions(rows: AccountRow[]): AccountEntryFilterOptionsVo {
  const platforms = [...new Set(rows.map((row) => row.platform))].sort((left, right) => left.localeCompare(right, 'zh-CN'));
  const tags = [...new Set(rows.flatMap((row) => row.tags))].sort((left, right) => left.localeCompare(right, 'zh-CN'));
  return { platforms, tags };
}

export function applyCreate(input: ParsedAccountInput, id: string, now: string): AccountRow {
  return {
    id,
    platform: input.platform || '',
    account: input.account || '',
    loginUrl: input.loginUrl,
    tags: input.tags || [],
    passwordHint: input.passwordHint,
    createdAt: now,
    updatedAt: now,
  };
}

export function applyUpdate(current: AccountRow, input: ParsedAccountInput, now: string): AccountRow {
  return {
    ...current,
    platform: input.platform ?? current.platform,
    account: input.account ?? current.account,
    loginUrl: input.loginUrlProvided ? input.loginUrl : current.loginUrl,
    tags: input.tagsProvided ? input.tags || [] : current.tags,
    passwordHint: input.passwordHintProvided ? input.passwordHint : current.passwordHint,
    updatedAt: now,
  };
}
