import { Button, Empty, Flex, Form, Input, Modal, Select, message } from '@sue/design-web-react';
import { useEffect, useState } from 'react';
import { ProductSurface } from '@ylib/product-surface-react';
import { productRef } from '@ylib/product-server';
import { useRendererPlatform } from '@true-north/plugin-sdk/renderer';
import { ITEM_KINDS, ITEM_STATUSES } from '@true-north/vo';
import type { ItineraryItemVo, TripDetailVo, UpsertItineraryItemVo } from '@true-north/vo';
import { TravelController } from '../../client';
import { pushActionTodo } from '../integrations/host';
import { calendarDay, formatInZone, toDateTimeInput, toStoredInstant } from '../../shared/schedule.ts';
import { StatusTag, kindLabel, travelError, useTravelText } from './status';

export default function ItineraryPanel(props: { detail: TripDetailVo; reload: () => Promise<void> }) {
  const t = useTravelText();
  const platform = useRendererPlatform();
  const [open, setOpen] = useState<ItineraryItemVo | 'new' | null>(null);
  const [form] = Form.useForm<UpsertItineraryItemVo>();
  const { detail } = props;

  useEffect(() => {
    if (!open) return;
    if (open === 'new') {
      form.resetFields();
      form.setFieldsValue({ kind: 'activity', status: 'planned' });
      return;
    }
    form.setFieldsValue({
      ...open,
      startAt: toDateTimeInput(open.startAt, detail.timeZone),
      endAt: toDateTimeInput(open.endAt, detail.timeZone),
    });
  }, [detail.timeZone, form, open]);

  const groups = new Map<string, ItineraryItemVo[]>();
  for (const item of detail.items) {
    const day = (item.startAt && calendarDay(item.startAt, detail.timeZone)) || detail.startDate;
    groups.set(day, [...(groups.get(day) || []), item]);
  }

  const save = async () => {
    const values = await form.validateFields();
    const body = {
      ...values,
      startAt: toStoredInstant(values.startAt, detail.timeZone),
      endAt: toStoredInstant(values.endAt, detail.timeZone),
    };
    try {
      const next = open && open !== 'new' ? await TravelController.updateItem(open.id, body) : await TravelController.createItem(detail.id, body);
      const stale = (next?.actions || []).filter((item) => item.todoUri && item.lastSyncError === 'travel.sync.stale');
      for (const action of stale) await pushActionTodo(platform.ipc, action, detail.timeZone);
      message.success(t('travel.action.save'));
      setOpen(null);
      await props.reload();
    } catch (error) {
      message.error(travelError(t, error));
    }
  };

  return (
    <ProductSurface id={productRef('travel.view.itinerary')}>
      <Flex vertical gap={16} className="p-5">
        <Flex justify="end"><Button type="primary" onClick={() => setOpen('new')}>{t('travel.action.addItem')}</Button></Flex>
        {!detail.items.length ? <Empty description={t('travel.empty.itinerary')} /> : [...groups.entries()].map(([day, items]) => (
          <section key={day}>
            <h2 className="text-title-3">{day}</h2>
            <Flex vertical gap={8}>
              {items.map((item) => (
                <Flex key={item.id} justify="space-between" align="center" className="rounded-lg bg-bg-2 p-4">
                  <div>
                    <strong>{formatInZone(item.startAt, detail.timeZone)} {item.title}</strong>
                    <p className="text-text-3 text-xs m-0">{kindLabel(t, item.kind)}{item.location ? ` · ${item.location}` : ''} </p>
                    <StatusTag status={item.status} />
                  </div>
                  <Flex gap={8}>
                    <Button size="small" onClick={() => void TravelController.moveItem(item.id, 'up').then(() => props.reload())}>{t('travel.action.moveUp')}</Button>
                    <Button size="small" onClick={() => void TravelController.moveItem(item.id, 'down').then(() => props.reload())}>{t('travel.action.moveDown')}</Button>
                    <Button size="small" onClick={() => setOpen(item)}>{t('travel.action.edit')}</Button>
                    <Button size="small" danger onClick={() => void TravelController.deleteItem(item.id).then(() => props.reload()).catch((error) => message.error(travelError(t, error)))}>{t('travel.action.delete')}</Button>
                  </Flex>
                </Flex>
              ))}
            </Flex>
          </section>
        ))}
      </Flex>
      <Modal title={t('travel.action.addItem')} open={!!open} onCancel={() => setOpen(null)} onOk={() => void save()} okText={t('travel.action.save')}>
        <Form form={form} layout="vertical">
          <Form.Item name="title" label={t('travel.field.title')} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="kind" label={t('travel.field.kind')}><Select options={ITEM_KINDS.map((kind) => ({ value: kind, label: kindLabel(t, kind) }))} /></Form.Item>
          <Form.Item name="status" label={t('travel.field.status')}><Select options={ITEM_STATUSES.map((status) => ({ value: status, label: t(`travel.status.${status}`) }))} /></Form.Item>
          <Form.Item name="startAt" label={t('travel.field.when')}><Input type="datetime-local" /></Form.Item>
          <Form.Item name="endAt" label={t('travel.field.until')}><Input type="datetime-local" /></Form.Item>
          <Form.Item name="location" label={t('travel.field.location')}><Input /></Form.Item>
          <Form.Item name="description" label={t('travel.field.description')}><Input.TextArea rows={3} /></Form.Item>
        </Form>
      </Modal>
    </ProductSurface>
  );
}
