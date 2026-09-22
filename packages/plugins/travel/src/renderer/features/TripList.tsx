import { Button, Empty, Flex, Form, Input, Modal, Select, Table, message } from '@sue/design-web-react';
import type { TableColumnProps } from '@sue/design-web-react';
import { useEffect, useMemo, useState } from 'react';
import { ProductSurface } from '@ylib/product-surface-react';
import { productRef } from '@ylib/product-server';
import { HOST_AI_START } from '@true-north/plugin-sdk';
import { useHostActions, usePluginRuntime } from '@true-north/plugin-sdk/renderer';
import type { PluginHubProps } from '@true-north/plugin-sdk';
import type { TripSummaryVo } from '@true-north/vo';
import { TravelController } from '../../client';
import { StatusTag, travelError, useTravelText } from './status';

const ZONES = ['Asia/Shanghai', 'Asia/Tokyo', 'Europe/Paris', 'America/New_York', 'UTC'];

export default function TripList(props: { navigate: PluginHubProps['navigate'] }) {
  const t = useTravelText();
  const hostActions = useHostActions();
  const { locale } = usePluginRuntime();
  const [list, setList] = useState<TripSummaryVo[]>([]);
  const [loading, setLoading] = useState(true);
  const [keyword, setKeyword] = useState('');
  const [open, setOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [paste, setPaste] = useState('');
  const [form] = Form.useForm();

  const load = async () => {
    setLoading(true);
    try {
      const result = await TravelController.list();
      setList(result?.list || []);
    } catch (error) {
      message.error(travelError(t, error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const rows = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    if (!needle) return list;
    return list.filter((item) => `${item.title} ${item.destination || ''}`.toLowerCase().includes(needle));
  }, [keyword, list]);

  const columns: TableColumnProps<TripSummaryVo>[] = [
    { title: t('travel.column.trip'), dataIndex: 'title', render: (_value, row) => row.destination ? `${row.title} · ${row.destination}` : row.title },
    { title: t('travel.column.when'), render: (_value, row) => `${row.startDate} – ${row.endDate}` },
    { title: t('travel.column.status'), dataIndex: 'status', render: (status: string) => <StatusTag status={status} /> },
    { title: t('travel.column.bookings'), render: (_value, row) => `${row.bookingBooked}/${row.bookingTotal}` },
    { title: t('travel.column.actions'), render: (_value, row) => `${row.actionDone}/${row.actionTotal}` },
    {
      title: t('travel.column.amount'),
      dataIndex: 'linkedAmount',
      render: (amount: number) => <span style={{ color: 'var(--sue-color-error)' }}>{amount ? `¥${amount.toFixed(2)}` : '—'}</span>,
    },
  ];

  const create = async () => {
    const values = await form.validateFields();
    try {
      const created = await TravelController.create(values);
      message.success(t('travel.action.save'));
      setOpen(false);
      form.resetFields();
      if (created?.id) props.navigate({ view: 'trip', id: created.id, tab: 'overview' });
    } catch (error) {
      message.error(travelError(t, error));
    }
  };

  return (
    <ProductSurface id={productRef('travel.view.trips')}>
      <Flex vertical container="full">
        <Flex container="fixed" align="center" justify="space-between" gap={12} className="w-full px-5">
          <Flex align="center" gap={8} wrap>
            <Input
              allowClear
              placeholder={t('travel.field.keyword')}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
          </Flex>
          <Flex gap={8}>
            <Button onClick={() => setPasteOpen(true)}>{t('travel.action.paste')}</Button>
            <Button type="primary" onClick={() => setOpen(true)}>{t('travel.action.create')}</Button>
          </Flex>
        </Flex>
        <Flex container="fill" className="px-5 pb-4">
          {!loading && !rows.length ? (
            <Empty description={t('travel.empty.trips')} />
          ) : (
            <Table
              className="w-full"
              rowKey="id"
              loading={loading}
              columns={columns}
              dataSource={rows}
              pagination={false}
              onRow={(row) => ({
                onClick: () => props.navigate({ view: 'trip', id: row.id, tab: 'overview' }),
                style: { cursor: 'pointer' },
              })}
            />
          )}
        </Flex>
        <Modal title={t('travel.action.create')} open={open} onCancel={() => setOpen(false)} onOk={() => void create()} okText={t('travel.action.save')}>
          <Form form={form} layout="vertical" initialValues={{ timeZone: 'Asia/Shanghai' }}>
            <Form.Item name="title" label={t('travel.field.title')} rules={[{ required: true }]}>
              <Input />
            </Form.Item>
            <Form.Item name="destination" label={t('travel.field.destination')}>
              <Input />
            </Form.Item>
            <Flex gap={8}>
              <Form.Item name="startDate" label={t('travel.field.start')} rules={[{ required: true }]}>
                <Input type="date" />
              </Form.Item>
              <Form.Item name="endDate" label={t('travel.field.end')} rules={[{ required: true }]}>
                <Input type="date" />
              </Form.Item>
            </Flex>
            <Form.Item name="timeZone" label={t('travel.field.timeZone')}>
              <Select options={ZONES.map((zone) => ({ value: zone, label: zone }))} />
            </Form.Item>
            <Form.Item name="notes" label={t('travel.field.notes')}>
              <Input.TextArea rows={3} />
            </Form.Item>
          </Form>
        </Modal>
        <Modal
          title={t('travel.paste.title')}
          open={pasteOpen}
          onCancel={() => setPasteOpen(false)}
          okText={t('travel.paste.send')}
          onOk={() => {
            const text = paste.trim();
            if (!text) return;
            void hostActions.invoke(HOST_AI_START, {
              message: `${locale.t('travel.paste.help')}\n\n${text}`,
            });
            setPasteOpen(false);
            setPaste('');
          }}
        >
          <p className="text-text-3">{t('travel.paste.help')}</p>
          <Input.TextArea rows={8} value={paste} onChange={(event) => setPaste(event.target.value)} placeholder={t('travel.field.paste')} />
        </Modal>
      </Flex>
    </ProductSurface>
  );
}
