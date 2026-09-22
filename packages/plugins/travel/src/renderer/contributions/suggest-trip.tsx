import { Button, Flex, Input, message } from '@sue/design-web-react';
import { useMemo, useState } from 'react';
import { ProductSurface } from '@ylib/product-surface-react';
import { productRef } from '@ylib/product-server';
import type { WorkbenchToolDefinition, WorkbenchToolProps } from '@true-north/plugin-sdk';
import { useNavigate } from 'react-router-dom';
import { hrefFromLocation } from '@true-north/plugin-sdk/renderer';
import type { CreateTripDraftVo } from '@true-north/vo';
import { travelIds } from '../../contract/index.ts';
import { useTravelText } from '../features/status';

type DraftPayload = CreateTripDraftVo & { adopted?: boolean; resource?: { uri?: string } };

function idFromUri(uri?: string) {
  return uri?.split('/').filter(Boolean).pop();
}

function Workspace(props: WorkbenchToolProps<DraftPayload>) {
  const t = useTravelText();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<DraftPayload>(props.payload);
  const [busy, setBusy] = useState(false);
  const steps = [t('travel.draft.trip'), t('travel.draft.days'), t('travel.draft.prepare'), t('travel.draft.confirm')];
  const invalidDays = useMemo(
    () => (draft.items || []).filter((item) => item.startAt && draft.startDate && item.startAt.slice(0, 10) < draft.startDate),
    [draft.items, draft.startDate],
  );

  if (props.payload.adopted || draft.adopted) {
    const id = idFromUri(draft.resource?.uri || props.payload.resource?.uri);
    return (
      <ProductSurface id={productRef('travel.view.draft')}>
        <Flex vertical gap={12} className="p-4">
          <strong>{t('travel.draft.saved')}</strong>
          <p className="text-text-3">{t('travel.draft.note')}</p>
          {id ? <Button type="primary" onClick={() => navigate(hrefFromLocation('travel', { view: 'trip', id, tab: 'overview' }))}>{t('travel.draft.open')}</Button> : null}
        </Flex>
      </ProductSurface>
    );
  }

  const save = async () => {
    setBusy(true);
    try {
      const result = await props.actions.adopt({ pluginId: 'travel', localId: 'createTrip', input: draft });
      if (result.status === 'applied' || result.status === 'noop') {
        const next = { ...draft, adopted: true, resource: result.resource };
        setDraft(next);
        await props.actions.updatePayload(next);
        message.success(t('travel.draft.saved'));
      } else message.error('reason' in result ? result.reason : t('travel.error.unknown'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ProductSurface id={productRef('travel.view.draft')}>
      <Flex vertical gap={12} className="p-4">
        <Flex gap={8} wrap>
          {steps.map((label, index) => (
            <Button key={label} type={index === step ? 'primary' : 'default'} onClick={() => setStep(index)}>{label}</Button>
          ))}
        </Flex>
        {step === 0 ? (
          <Flex vertical gap={8}>
            <Input value={draft.title || ''} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder={t('travel.field.title')} />
            <Input value={draft.destination || ''} onChange={(event) => setDraft({ ...draft, destination: event.target.value })} placeholder={t('travel.field.destination')} />
            <Input type="date" value={draft.startDate || ''} onChange={(event) => setDraft({ ...draft, startDate: event.target.value })} />
            <Input type="date" value={draft.endDate || ''} onChange={(event) => setDraft({ ...draft, endDate: event.target.value })} />
            <Input value={draft.timeZone || 'Asia/Shanghai'} onChange={(event) => setDraft({ ...draft, timeZone: event.target.value })} placeholder={t('travel.field.timeZone')} />
          </Flex>
        ) : null}
        {step === 1 ? (
          <Flex vertical gap={8}>
            {(draft.items || []).map((item, index) => (
              <Flex key={item.key || index} vertical gap={4}>
                <Input
                  value={item.title}
                  status={invalidDays.includes(item) ? 'error' : undefined}
                  onChange={(event) => {
                    const items = [...(draft.items || [])];
                    items[index] = { ...item, title: event.target.value };
                    setDraft({ ...draft, items });
                  }}
                />
                <span className="text-text-3 text-xs">{item.startAt || t('travel.field.when')}{invalidDays.includes(item) ? ` · ${t('travel.error.outside')}` : ''}</span>
              </Flex>
            ))}
            {!(draft.items || []).length ? <p className="text-text-3">{t('travel.empty.itinerary')}</p> : null}
          </Flex>
        ) : null}
        {step === 2 ? (
          <Flex vertical gap={8}>
            {(draft.bookings || []).map((booking) => <p key={booking.key || booking.title} className="m-0">{booking.title}</p>)}
            {(draft.actions || []).map((action) => <p key={action.title} className="m-0">{action.title}</p>)}
            <p className="text-text-3">{t('travel.draft.note')}</p>
          </Flex>
        ) : null}
        {step === 3 ? (
          <Flex vertical gap={8}>
            <p>{draft.title} · {draft.startDate} – {draft.endDate}</p>
            <p className="text-text-3">{t('travel.draft.note')}</p>
            <Button type="primary" loading={busy} disabled={invalidDays.length > 0} onClick={() => void save()}>{t('travel.action.save')}</Button>
          </Flex>
        ) : null}
        <Flex justify="end" gap={8}>
          {step > 0 ? <Button onClick={() => setStep(step - 1)}>{t('travel.action.back')}</Button> : null}
          {step < 3 ? <Button type="primary" onClick={() => setStep(step + 1)}>{t('travel.draft.confirm')}</Button> : null}
        </Flex>
      </Flex>
    </ProductSurface>
  );
}

export const suggestTripTool: WorkbenchToolDefinition<DraftPayload> = {
  workspaceKey: travelIds.workspace,
  title: (payload) => payload.title || 'travel',
  entryLabel: (payload) => payload.title || 'travel',
  autoOpen: ({ force }) => force,
  parsePayload: (payload) => payload as DraftPayload,
  Component: Workspace,
};
