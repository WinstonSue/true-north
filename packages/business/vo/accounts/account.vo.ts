import type { BaseEntityVo } from '../common';

export type AccountEntrySummaryVo = BaseEntityVo & {
  platform: string;
  account: string;
  loginUrl?: string;
  tags: string[];
};

export type AccountEntryDetailVo = AccountEntrySummaryVo & {
  passwordHint?: string;
};

export type CreateAccountEntryVo = {
  platform: string;
  account: string;
  loginUrl?: string;
  tags?: string[];
  passwordHint?: string;
};

export type UpdateAccountEntryVo = Partial<CreateAccountEntryVo>;

export type AccountEntryFilterVo = {
  keyword?: string;
  platform?: string;
  tag?: string;
  page?: number;
  pageSize?: number;
};

export type AccountEntryListVo = {
  list: AccountEntrySummaryVo[];
  total: number;
  page: number;
  pageSize: number;
};

export type AccountEntryFilterOptionsVo = {
  platforms: string[];
  tags: string[];
};
