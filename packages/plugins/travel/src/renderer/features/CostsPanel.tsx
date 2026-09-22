import { Button, Empty, Flex, Form, Input, InputNumber, Modal, Select, message } from '@sue/design-web-react';
import { useEffect, useState } from 'react';
import { ProductSurface } from '@ylib/product-surface-react';
import { productRef } from '@ylib/product-server';
import { useRendererPlatform } from '@true-north/plugin-sdk/renderer';
import { PAYMENT_STATUSES, TRAVEL_CURRENCY } from '@true-north/vo';
import type { TripCostVo, TripDetailVo, UpsertTripCostVo } from '@true-north/vo';
import { TravelController } from '../../client';
import { bookCost } from '../integrations/host';
import { useOpenResource } from './open-resource';
import { StatusTag, travelError, useTravelText } from './status';

export default function CostsPanel(props: { detail: TripDetailVo; reload: () => Promise<void> }) {
  const t = useTravelText();
  const platform = useRendererPlatform();
  const openResource = useOpenResource();
  const [open, setOpen] = useState<TripCostVo | 'new' | null>(null);
  const [form] = Form.useForm<UpsertTripCostVo>();
  const estimated = props.detail.costs.filter((item) => item.paymentStatus === 'estimated').reduce((sum, item) => sum + item.amount, 0);
  const paid = props.detail.costs.filter((item) => item.paymentStatus === 'paid').reduce((sum, item) => sum + item.amount, 0);
  const linked = props.detail.costs.filter((item) => item.accountingState === 'linked').reduce((sum, item) => sum + item.amount, 0);
  const unlinked = props.detail.costs.filter((item) => item.paymentStatus === 'paid' && item.accountingState !== 'linked').reduce((sum, item) => sum + item.amount, 0);

  useEffect(() => {
    if (!open) return;
    if (open === 'new') {
      form.resetFields();
      form.setFieldsValue({ paymentStatus: 'estimated', currency: TRAVEL_CURRENCY });
      return;
    }
    form.setFieldsValue(open);
  }, [form, open]);

  const save = async () => {
    const values = await form.validateFields();
    try {
      if (open && open !== 'new') await TravelController.updateCost(open.id, { ...values, currency: TRAVEL_CURRENCY });
      else await TravelController.createCost(props.detail.id, { ...values, currency: TRAVEL_CURRENCY });
      message.success(t('travel.action.save'));
      setOpen(null);
      await props.reload();
    } catch (error) {
      message.error(travelError(t, error));
    }
  };

  return (
    <ProductSurface id={productRef('travel.view.costs')}>
      <Flex vertical gap={16} className="p-5">
        <Flex justify="space-between" align="center">
          <p className="m-0">
            {t('travel.money.estimated')} ¥{estimated.toFixed(2)} · {t('travel.money.paid')} ¥{paid.toFixed(2)} · {t('travel.money.linked')} <span style={{ color: 'var(--sue-color-error)' }}>¥{linked.toFixed(2)}</span> · {t('travel.money.unlinked')} ¥{unlinked.toFixed(2)}
          </p>
          <Button type="primary" onClick={() => setOpen('new')}>{t('travel.action.addCost')}</Button>
        </Flex>
        {!props.detail.costs.length ? <Empty description={t('travel.empty.costs')} /> : props.detail.costs.map((cost) => (
          <Flex key={cost.id} justify="space-between" align="center" className="rounded-lg bg-bg-2 p-4">
            <div>
              <strong>{cost.title}</strong>
              <p className="m-0" style={{ color: 'var(--sue-color-error)' }}>¥{cost.amount.toFixed(2)} {TRAVEL_CURRENCY}</p>
              <Flex gap={8}><StatusTag status={cost.paymentStatus} /><StatusTag status={cost.accountingState} /></Flex>
              {cost.lastSyncError ? <p className="text-xs m-0">{t(cost.lastSyncError)}</p> : null}
            </div>
            <Flex gap={8}>
              {cost.paymentStatus === 'paid' && !cost.expenseUri ? <Button size="small" type="primary" onClick={() => void bookCost(platform.ipc, cost.id).then((result) => { if (!result.ok) message.error(t('travel.error.unknown')); return props.reload(); })}>{t('travel.action.book')}</Button> : null}
              {cost.expenseUri ? <Button size="small" onClick={() => openResource(cost.expenseUri)}>{t('travel.action.openBill')}</Button> : null}
              <Button size="small" onClick={() => setOpen(cost)}>{t('travel.action.edit')}</Button>
              <Button size="small" danger onClick={() => void TravelController.deleteCost(cost.id).then(() => props.reload()).catch((error) => message.error(travelError(t, error)))}>{t('travel.action.delete')}</Button>
            </Flex>
          </Flex>
        ))}
      </Flex>
      <Modal title={t('travel.action.addCost')} open={!!open} onCancel={() => setOpen(null)} onOk={() => void save()} okText={t('travel.action.save')}>
        <Form form={form} layout="vertical">
          <Form.Item name="title" label={t('travel.field.title')} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="amount" label={t('travel.field.amount')} rules={[{ required: true }]}><InputNumber min={0.01} /></Form.Item>
          <Form.Item label={t('travel.field.currency')}><Input value={TRAVEL_CURRENCY} disabled /></Form.Item>
          <Form.Item name="paymentStatus" label={t('travel.field.paid')}><Select options={PAYMENT_STATUSES.map((status) => ({ value: status, label: t(`travel.status.${status}`) }))} /></Form.Item>
          <Form.Item name="occurredAt" label={t('travel.field.when')}><Input type="datetime-local" /></Form.Item>
          <Form.Item name="bookingId" label={t('travel.tab.bookings')}><Select allowClear options={props.detail.bookings.map((item) => ({ value: item.id, label: item.title }))} /></Form.Item>
          <Form.Item name="itineraryItemId" label={t('travel.tab.itinerary')}><Select allowClear options={props.detail.items.map((item) => ({ value: item.id, label: item.title }))} /></Form.Item>
        </Form>
      </Modal>
    </ProductSurface>
  );
}
