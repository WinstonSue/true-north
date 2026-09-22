import { Button, Empty, Flex, Form, Input, InputNumber, Modal, Select, message } from '@sue/design-web-react';
import { useEffect, useState } from 'react';
import { ProductSurface } from '@ylib/product-surface-react';
import { productRef } from '@ylib/product-server';
import { useRendererPlatform } from '@true-north/plugin-sdk/renderer';
import { ANCHOR_POINTS, ANCHOR_TYPES, COMPLETION_EFFECTS, SCHEDULE_MODES } from '@true-north/vo';
import type { TravelActionVo, TripDetailVo, UpsertTravelActionVo } from '@true-north/vo';
import { TravelController } from '../../client';
import { clearTodoAssociation, completeLinkedTodo, deleteLinkedTodo, ensureTodoCompletionLink, pushActionTodo } from '../integrations/host';
import { formatInZone, toDateTimeInput, toStoredInstant } from '../../shared/schedule.ts';
import { useOpenResource } from './open-resource';
import { StatusTag, travelError, useTravelText } from './status';

function todoIdOf(uri?: string) {
  const prefix = 'tn://growth/todos/';
  return uri?.startsWith(prefix) ? uri.slice(prefix.length) : undefined;
}

export default function ActionsPanel(props: { detail: TripDetailVo; reload: () => Promise<void> }) {
  const t = useTravelText();
  const platform = useRendererPlatform();
  const openResource = useOpenResource();
  const [open, setOpen] = useState<TravelActionVo | 'new' | null>(null);
  const [form] = Form.useForm<UpsertTravelActionVo>();
  const [notice, setNotice] = useState<string>();

  useEffect(() => {
    if (!open) return;
    if (open === 'new') {
      form.resetFields();
      form.setFieldsValue({ scheduleMode: 'absolute', completionEffect: 'action_only', anchorType: 'trip', anchorPoint: 'start', offsetMinutes: 0 });
      return;
    }
    form.setFieldsValue({
      ...open,
      absoluteDueAt: toDateTimeInput(open.absoluteDueAt || open.dueAt, props.detail.timeZone),
    });
  }, [form, open, props.detail.timeZone]);

  const save = async () => {
    const values = await form.validateFields();
    const body = {
      ...values,
      absoluteDueAt: values.scheduleMode === 'absolute' ? toStoredInstant(values.absoluteDueAt, props.detail.timeZone) : undefined,
    };
    try {
      if (open && open !== 'new') await TravelController.updateAction(open.id, body);
      else await TravelController.createAction(props.detail.id, body);
      if (open && open !== 'new' && open.todoUri) await pushActionTodo(platform.ipc, { ...open, ...body, dueAt: body.absoluteDueAt || open.dueAt }, props.detail.timeZone);
      message.success(t('travel.action.save'));
      setOpen(null);
      await props.reload();
    } catch (error) {
      message.error(travelError(t, error));
    }
  };

  const sync = async (action: TravelActionVo) => {
    const result = await pushActionTodo(platform.ipc, action, props.detail.timeZone);
    if (!result.ok) {
      const failed = 'result' in result ? result.result : undefined;
      message.error(travelError(t, new Error(failed && 'reason' in failed ? failed.reason : 'travel.error.unknown')));
    } else if ('reason' in result && result.reason === 'missing-definition') setNotice(t('travel.sync.missing'));
    else if ('reason' in result && result.reason === 'occupied') setNotice(t('travel.sync.occupied'));
    else setNotice(undefined);
    await props.reload();
  };

  const finish = async (action: TravelActionVo) => {
    try {
      if (action.todoUri) {
        const result = await completeLinkedTodo(platform.ipc, action);
        if (result.status !== 'applied' && result.status !== 'noop') {
          message.error(travelError(t, new Error('reason' in result ? result.reason : result.status)));
        }
        for (let attempt = 0; attempt < 5; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          const next = await TravelController.detail(props.detail.id);
          if (next?.actions.find((item) => item.id === action.id)?.status === 'done') break;
        }
      } else {
        await TravelController.completeLocal(action.id);
      }
      await props.reload();
    } catch (error) {
      message.error(travelError(t, error));
    }
  };

  const remove = async (action: TravelActionVo, alsoTodo: boolean) => {
    const todoId = todoIdOf(action.todoUri);
    try {
      if (alsoTodo && action.todoUri) {
        const result = await deleteLinkedTodo(platform.ipc, action);
        if (result.status !== 'applied' && result.status !== 'noop') {
          message.error(t('travel.status.conflict'));
          await props.reload();
          return;
        }
      } else if (todoId) {
        await clearTodoAssociation(platform.ipc, todoId);
      }
      await TravelController.deleteAction(action.id);
      await props.reload();
    } catch (error) {
      message.error(travelError(t, error));
    }
  };

  return (
    <ProductSurface id={productRef('travel.view.actions')}>
      <Flex vertical gap={16} className="p-5">
        <Flex justify="end" gap={8}>
          <Button onClick={() => void Promise.all(props.detail.actions.filter((item) => !item.todoUri && item.status === 'pending').map((item) => sync(item)))}>{t('travel.action.syncAll')}</Button>
          <Button type="primary" onClick={() => setOpen('new')}>{t('travel.action.addAction')}</Button>
        </Flex>
        {notice ? <p className="text-text-3">{notice}</p> : null}
        {!props.detail.actions.length ? <Empty description={t('travel.empty.actions')} /> : props.detail.actions.map((action) => (
          <Flex key={action.id} justify="space-between" align="center" className="rounded-lg bg-bg-2 p-4" gap={12}>
            <div>
              <strong>{action.title}</strong>
              <p className="text-text-3 text-xs m-0">{formatInZone(action.dueAt, props.detail.timeZone)} · {t(`travel.effect.${action.completionEffect}`)}</p>
              <Flex gap={8}><StatusTag status={action.status} /><StatusTag status={action.syncState} /></Flex>
              {action.lastSyncError ? <p className="text-xs m-0">{t(action.lastSyncError)}</p> : null}
            </div>
            <Flex gap={8} wrap>
              {action.status === 'pending' ? <Button size="small" type="primary" onClick={() => void finish(action)}>{t('travel.action.complete')}</Button> : null}
              {!action.todoUri ? <Button size="small" onClick={() => void sync(action)}>{t('travel.action.sync')}</Button> : <Button size="small" onClick={() => void sync(action)}>{t('travel.action.updateTodo')}</Button>}
              {action.todoUri ? <Button size="small" onClick={() => openResource(action.todoUri)}>{t('travel.action.openTodo')}</Button> : null}
              {action.syncState === 'conflict' ? <Button size="small" onClick={() => void TravelController.syncAction(action.id, { syncState: 'synced', lastSyncError: null, conflictRevision: null, todoRevision: action.conflictRevision || action.todoRevision }).then(() => props.reload())}>{t('travel.action.acceptTodo')}</Button> : null}
              {action.todoUri ? <Button size="small" onClick={() => void ensureTodoCompletionLink(platform.ipc, todoIdOf(action.todoUri) || '').then((result) => setNotice(result.linked ? undefined : t(result.reason === 'occupied' ? 'travel.sync.occupied' : 'travel.sync.missing')))}>{t('travel.action.linkBackfill')}</Button> : null}
              <Button size="small" onClick={() => setOpen(action)}>{t('travel.action.edit')}</Button>
              <Button size="small" danger onClick={() => void remove(action, false)}>{t('travel.action.delete')}</Button>
              {action.todoUri ? <Button size="small" danger onClick={() => void remove(action, true)}>{t('travel.action.deleteTodo')}</Button> : null}
            </Flex>
          </Flex>
        ))}
      </Flex>
      <Modal title={t('travel.action.addAction')} open={!!open} onCancel={() => setOpen(null)} onOk={() => void save()} okText={t('travel.action.save')}>
        <Form form={form} layout="vertical">
          <Form.Item name="title" label={t('travel.field.title')} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="description" label={t('travel.field.description')}><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="scheduleMode" label={t('travel.field.schedule')}><Select options={SCHEDULE_MODES.map((mode) => ({ value: mode, label: t(`travel.schedule.${mode}`) }))} /></Form.Item>
          <Form.Item name="absoluteDueAt" label={t('travel.field.when')}><Input type="datetime-local" /></Form.Item>
          <Form.Item name="anchorType" label={t('travel.field.anchor')}><Select options={ANCHOR_TYPES.map((anchor) => ({ value: anchor, label: t(`travel.anchor.${anchor}`) }))} /></Form.Item>
          <Form.Item name="anchorId" label={t('travel.tab.itinerary')}><Select allowClear options={props.detail.items.map((item) => ({ value: item.id, label: item.title }))} /></Form.Item>
          <Form.Item name="anchorPoint" label={t('travel.anchor.start')}><Select options={ANCHOR_POINTS.map((point) => ({ value: point, label: t(`travel.anchor.${point}`) }))} /></Form.Item>
          <Form.Item name="offsetMinutes" label={t('travel.field.offset')}><InputNumber /></Form.Item>
          <Form.Item name="itineraryItemId" label={t('travel.tab.itinerary')}><Select allowClear options={props.detail.items.map((item) => ({ value: item.id, label: item.title }))} /></Form.Item>
          <Form.Item name="bookingId" label={t('travel.tab.bookings')}><Select allowClear options={props.detail.bookings.map((item) => ({ value: item.id, label: item.title }))} /></Form.Item>
          <Form.Item name="completionEffect" label={t('travel.field.effect')}><Select options={COMPLETION_EFFECTS.map((effect) => ({ value: effect, label: t(`travel.effect.${effect}`) }))} /></Form.Item>
        </Form>
      </Modal>
    </ProductSurface>
  );
}
