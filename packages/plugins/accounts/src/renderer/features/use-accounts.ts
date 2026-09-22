import { useCallback, useEffect, useState } from 'react';
import type { AccountEntryFilterOptionsVo, AccountEntryListVo, AccountEntrySummaryVo } from '@true-north/vo';
import { AccountsController } from '../../client';

export type AccountQuery = {
  keyword: string;
  platform?: string;
  tag?: string;
  page: number;
};

const EMPTY_OPTIONS: AccountEntryFilterOptionsVo = { platforms: [], tags: [] };

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'accounts.error.unknownError';
}

export function useAccounts() {
  const [query, setQuery] = useState<AccountQuery>({ keyword: '', page: 1 });
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState<AccountEntryListVo>({ list: [], total: 0, page: 1, pageSize: 20 });
  const [options, setOptions] = useState<AccountEntryFilterOptionsVo>(EMPTY_OPTIONS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery((current) => ({ ...current, keyword, page: current.keyword === keyword ? current.page : 1 }));
    }, 300);
    return () => clearTimeout(timer);
  }, [keyword]);

  const load = useCallback(async (next = query) => {
    setLoading(true);
    try {
      const [list, nextOptions] = await Promise.all([
        AccountsController.list({
          keyword: next.keyword || undefined,
          platform: next.platform,
          tag: next.tag,
          page: next.page,
          pageSize: 20,
        }),
        AccountsController.options(),
      ]);
      setPage(list || { list: [], total: 0, page: next.page, pageSize: 20 });
      setOptions(nextOptions || EMPTY_OPTIONS);
      setError(undefined);
    } catch (cause) {
      setPage({ list: [], total: 0, page: next.page, pageSize: 20 });
      setError(messageOf(cause));
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  const changeFilter = (patch: Partial<AccountQuery>) => {
    setQuery((current) => ({ ...current, ...patch, page: patch.page ?? 1 }));
  };

  const clearFilters = () => {
    setKeyword('');
    setQuery({ keyword: '', page: 1 });
  };

  const afterDelete = async () => {
    const nextPage = page.list.length === 1 && query.page > 1 ? query.page - 1 : query.page;
    const next = { ...query, page: nextPage };
    setQuery(next);
    if (next.page === query.page) await load(next);
  };

  return {
    keyword,
    setKeyword,
    query,
    page,
    options,
    loading,
    error,
    filtered: Boolean(query.keyword || query.platform || query.tag),
    rows: page.list as AccountEntrySummaryVo[],
    reload: () => load(),
    changeFilter,
    clearFilters,
    afterDelete,
    setPage: (next: number) => changeFilter({ page: next }),
  };
}
