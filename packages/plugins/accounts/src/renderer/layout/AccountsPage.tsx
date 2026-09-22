import { Alert, Button, Empty, Flex, Input, Popconfirm, Select, Table, Tag, message } from '@sue/design-web-react';
import type { TableColumnProps } from '@sue/design-web-react';
import { useState } from 'react';
import { ProductSurface } from '@ylib/product-surface-react';
import { productRef } from '@ylib/product-server';
import { HOST_BROWSER_OPEN } from '@true-north/plugin-sdk';
import { useHostActions, usePluginRuntime } from '@true-north/plugin-sdk/renderer';
import dayjs from 'dayjs';
import type { AccountEntrySummaryVo } from '@true-north/vo';
import { AccountsController } from '../../client';
import { isHttpUrl } from '../../main/service/account-input.ts';
import { AccountEditor } from '../features/AccountEditor';
import { useAccounts } from '../features/use-accounts';

type EditorMode =
  | { kind: 'create' }
  | { kind: 'view'; summary: AccountEntrySummaryVo }
  | { kind: 'edit'; summary: AccountEntrySummaryVo };

export default function AccountsPage() {
  const { locale } = usePluginRuntime();
  const t = locale.t;
  const hostActions = useHostActions();
  const accounts = useAccounts();
  const [editor, setEditor] = useState<EditorMode | null>(null);

  const remove = async (row: AccountEntrySummaryVo) => {
    try {
      const removed = await AccountsController.remove(row.id);
      if (!removed) {
        message.error(t('accounts.error.missing'));
        return;
      }
      message.success(t('accounts.deleted'));
      await accounts.afterDelete();
    } catch (error) {
      message.error(t(error instanceof Error && error.message.startsWith('accounts.') ? error.message : 'accounts.error.unknownError'));
    }
  };

  const columns: TableColumnProps<AccountEntrySummaryVo>[] = [
    { title: t('accounts.column.platform'), dataIndex: 'platform' },
    { title: t('accounts.column.account'), dataIndex: 'account' },
    {
      title: t('accounts.column.tags'),
      dataIndex: 'tags',
      render: (tags: string[]) => tags?.length ? tags.map((tag) => <Tag key={tag}>{tag}</Tag>) : '—',
    },
    {
      title: t('accounts.column.url'),
      dataIndex: 'loginUrl',
      render: (url?: string) => url || '—',
    },
    {
      title: t('accounts.column.updated'),
      dataIndex: 'updatedAt',
      render: (value: string) => dayjs(value).format('YYYY-MM-DD HH:mm'),
    },
    {
      title: t('accounts.column.actions'),
      dataIndex: 'id',
      render: (_id: string, row: AccountEntrySummaryVo) => (
        <Flex gap={8} wrap onClick={(event) => event.stopPropagation()}>
          <Button size="small" onClick={() => setEditor({ kind: 'view', summary: row })}>{t('accounts.action.view')}</Button>
          <Button size="small" onClick={() => setEditor({ kind: 'edit', summary: row })}>{t('accounts.action.edit')}</Button>
          {row.loginUrl && isHttpUrl(row.loginUrl) ? (
            <Button size="small" onClick={() => void hostActions.invoke(HOST_BROWSER_OPEN, row.loginUrl)}>{t('accounts.action.open')}</Button>
          ) : null}
          <Popconfirm
            title={t('accounts.delete.title')}
            description={`${row.platform} · ${row.account}. ${t('accounts.delete.body')}`}
            okText={t('accounts.action.delete')}
            cancelText={t('accounts.action.cancel')}
            onConfirm={() => void remove(row)}
          >
            <Button size="small" danger>{t('accounts.action.delete')}</Button>
          </Popconfirm>
        </Flex>
      ),
    },
  ];

  const body = accounts.error ? (
    <Alert
      type="error"
      showIcon
      title={t(accounts.error.startsWith('accounts.') ? accounts.error : 'accounts.error.unknownError')}
      action={<Button onClick={() => void accounts.reload()}>{t('accounts.action.retry')}</Button>}
    />
  ) : !accounts.loading && accounts.rows.length === 0 ? (
    <Empty description={accounts.filtered ? t('accounts.empty.filtered') : `${t('accounts.empty.title')} ${t('accounts.empty.description')}`} />
  ) : (
    <Table
      rowKey="id"
      columns={columns}
      dataSource={accounts.rows}
      loading={accounts.loading}
      pagination={{
        current: accounts.query.page,
        pageSize: accounts.page.pageSize,
        total: accounts.page.total,
        onChange: (next: number) => accounts.setPage(next),
      }}
      onRow={(row) => ({ onClick: () => setEditor({ kind: 'view', summary: row }) })}
    />
  );

  return (
    <Flex vertical container="full">
      <Flex container="fixed" align="center" justify="space-between" gap={12} className="w-full px-5">
        <Flex align="center" gap={8} wrap>
          <Input
            allowClear
            value={accounts.keyword}
            placeholder={t('accounts.search.placeholder')}
            onChange={(event) => accounts.setKeyword(event.target.value)}
          />
          <Select
            allowClear
            placeholder={t('accounts.filter.platform')}
            value={accounts.query.platform}
            options={accounts.options.platforms.map((item) => ({ value: item, label: item }))}
            onChange={(value) => accounts.changeFilter({ platform: value || undefined })}
          />
          <Select
            allowClear
            placeholder={t('accounts.filter.tag')}
            value={accounts.query.tag}
            options={accounts.options.tags.map((item) => ({ value: item, label: item }))}
            onChange={(value) => accounts.changeFilter({ tag: value || undefined })}
          />
          {accounts.filtered ? <Button onClick={accounts.clearFilters}>{t('accounts.action.clear')}</Button> : null}
        </Flex>
        <Button type="primary" onClick={() => setEditor({ kind: 'create' })}>{t('accounts.action.create')}</Button>
      </Flex>
      <ProductSurface id={productRef('accounts.view.list')}>
        <Flex vertical container="fill" className="w-full px-5 pb-4">
          {body}
        </Flex>
      </ProductSurface>
      <AccountEditor
        mode={editor}
        onClose={() => setEditor(null)}
        onSaved={async (created) => {
          setEditor(null);
          if (created) accounts.changeFilter({ page: 1 });
          else await accounts.reload();
        }}
      />
    </Flex>
  );
}
