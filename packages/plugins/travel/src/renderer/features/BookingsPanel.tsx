import { Button, Empty, Flex, Form, Input, Modal, Segmented, Select, message } from '@sue/design-web-react';
import { useEffect, useState } from 'react';
import { ProductSurface } from '@ylib/product-surface-react';
import { productRef } from '@ylib/product-server';
import { BOOKING_KINDS, BOOKING_STATUSES } from '@true-north/vo';
import type { BookingKind, BookingVo, TripDetailVo, UpsertBookingVo } from '@true-north/vo';
import { TravelController } from '../../client';
import { StatusTag, kindLabel, travelError, useTravelText } from './status';

export default function BookingsPanel(props: { detail: TripDetailVo; reload: () => Promise<void> }) {
  const t = useTravelText();
  const [kind, setKind] = useState<BookingKind | 'all'>('all');
  const [open, setOpen] = useState<BookingVo | 'new' | null>(null);
  const [form] = Form.useForm<UpsertBookingVo>();
  const rows = props.detail.bookings.filter((item) => kind === 'all' || item.kind === kind);

  useEffect(() => {
    if (!open) return;
    if (open === 'new') {
      form.resetFields();
      form.setFieldsValue({ kind: kind === 'all' ? 'flight' : kind, status: 'needed' });
      return;
    }
    form.setFieldsValue(open);
  }, [form, kind, open]);

  const save = async () => {
    const values = await form.validateFields();
    try {
      if (open && open !== 'new') await TravelController.updateBooking(open.id, values);
      else await TravelController.createBooking(props.detail.id, values);
      message.success(t('travel.action.save'));
      setOpen(null);
      await props.reload();
    } catch (error) {
      message.error(travelError(t, error));
    }
  };

  return (
    <ProductSurface id={productRef('travel.view.bookings')}>
      <Flex vertical gap={16} className="p-5">
        <Flex justify="space-between" align="center" gap={12} wrap>
          <Segmented
            value={kind}
            onChange={(value) => setKind(value as BookingKind | 'all')}
            options={[{ value: 'all', label: t('travel.filter.all') }, ...BOOKING_KINDS.map((item) => ({ value: item, label: kindLabel(t, item) }))]}
          />
          <Button type="primary" onClick={() => setOpen('new')}>{t('travel.action.addBooking')}</Button>
        </Flex>
        {!rows.length ? <Empty description={t('travel.empty.bookings')} /> : rows.map((item) => (
          <Flex key={item.id} justify="space-between" align="center" className="rounded-lg bg-bg-2 p-4">
            <div>
              <strong>{item.title}</strong>
              <p className="text-text-3 text-xs m-0">{kindLabel(t, item.kind)}{item.confirmationNo ? ` · ${item.confirmationNo}` : ''}</p>
              <StatusTag status={item.status} />
            </div>
            <Flex gap={8}>
              <Button size="small" onClick={() => void TravelController.applyTemplates(item.id).then(() => props.reload()).then(() => message.success(t('travel.action.templates')))}>{t('travel.action.templates')}</Button>
              <Button size="small" onClick={() => setOpen(item)}>{t('travel.action.edit')}</Button>
              <Button size="small" danger onClick={() => void TravelController.deleteBooking(item.id).then(() => props.reload()).catch((error) => message.error(travelError(t, error)))}>{t('travel.action.delete')}</Button>
            </Flex>
          </Flex>
        ))}
      </Flex>
      <Modal title={t('travel.action.addBooking')} open={!!open} onCancel={() => setOpen(null)} onOk={() => void save()} okText={t('travel.action.save')}>
        <Form form={form} layout="vertical">
          <Form.Item name="title" label={t('travel.field.title')} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="kind" label={t('travel.field.kind')}><Select options={BOOKING_KINDS.map((item) => ({ value: item, label: kindLabel(t, item) }))} /></Form.Item>
          <Form.Item name="status" label={t('travel.field.status')}><Select options={BOOKING_STATUSES.map((status) => ({ value: status, label: t(`travel.status.${status}`) }))} /></Form.Item>
          <Form.Item name="itineraryItemId" label={t('travel.tab.itinerary')}><Select allowClear options={props.detail.items.map((item) => ({ value: item.id, label: item.title }))} /></Form.Item>
          <Form.Item name="provider" label={t('travel.field.provider')}><Input /></Form.Item>
          <Form.Item name="confirmationNo" label={t('travel.field.confirmation')}><Input /></Form.Item>
          <Form.Item name="bookingDeadline" label={t('travel.field.deadline')}><Input type="datetime-local" /></Form.Item>
          <Form.Item name="notes" label={t('travel.field.notes')}><Input.TextArea rows={3} /></Form.Item>
        </Form>
      </Modal>
    </ProductSurface>
  );
}
