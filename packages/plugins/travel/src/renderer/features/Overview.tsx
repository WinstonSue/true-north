import { Flex } from '@sue/design-web-react';
import { ProductSurface } from '@ylib/product-surface-react';
import { productRef } from '@ylib/product-server';
import type { TripDetailVo } from '@true-north/vo';
import { formatInZone } from '../../shared/schedule.ts';
import { StatusTag, useTravelText } from './status';

export default function Overview(props: { detail: TripDetailVo }) {
  const t = useTravelText();
  const { detail } = props;
  const next = [...detail.items].find((item) => item.status === 'planned') || detail.items[0];
  const unbooked = detail.bookings.filter((item) => item.status === 'needed' || item.status === 'booking');
  const upcoming = [...detail.actions].filter((item) => item.status === 'pending').sort((left, right) => (left.dueAt || '').localeCompare(right.dueAt || '')).slice(0, 5);
  const estimated = detail.costs.filter((item) => item.paymentStatus === 'estimated').reduce((sum, item) => sum + item.amount, 0);
  const paid = detail.costs.filter((item) => item.paymentStatus === 'paid').reduce((sum, item) => sum + item.amount, 0);
  const linked = detail.costs.filter((item) => item.accountingState === 'linked').reduce((sum, item) => sum + item.amount, 0);
  const problems = [
    ...detail.actions.filter((item) => item.syncState === 'conflict' || item.syncState === 'error' || item.lastSyncError === 'travel.sync.stale'),
    ...detail.costs.filter((item) => item.accountingState === 'conflict' || item.accountingState === 'error'),
  ];

  return (
    <ProductSurface id={productRef('travel.view.overview')}>
      <Flex vertical gap={16} className="p-5">
        {!detail.items.length && !detail.bookings.length ? <p className="text-text-3">{t('travel.empty.overview')}</p> : null}
        <section>
          <h2 className="text-title-3">{t('travel.section.next')}</h2>
          {next ? <p>{next.title} · {formatInZone(next.startAt, detail.timeZone) || detail.startDate} <StatusTag status={next.status} /></p> : <p className="text-text-3">—</p>}
        </section>
        <section>
          <h2 className="text-title-3">{t('travel.section.unbooked')}</h2>
          {unbooked.length ? unbooked.map((item) => <p key={item.id}>{item.title} <StatusTag status={item.status} /></p>) : <p className="text-text-3">—</p>}
        </section>
        <section>
          <h2 className="text-title-3">{t('travel.section.upcomingActions')}</h2>
          {upcoming.length ? upcoming.map((item) => <p key={item.id}>{formatInZone(item.dueAt, detail.timeZone)} · {item.title}</p>) : <p className="text-text-3">—</p>}
        </section>
        <section>
          <h2 className="text-title-3">{t('travel.section.money')}</h2>
          <p>{t('travel.money.estimated')} ¥{estimated.toFixed(2)} · {t('travel.money.paid')} ¥{paid.toFixed(2)} · {t('travel.money.linked')} <span style={{ color: 'var(--sue-color-error)' }}>¥{linked.toFixed(2)}</span></p>
        </section>
        <section>
          <h2 className="text-title-3">{t('travel.section.problems')}</h2>
          {problems.length ? problems.map((item) => <p key={item.id}>{item.title} · {t(item.lastSyncError || `travel.status.${'syncState' in item ? item.syncState : item.accountingState}`)}</p>) : <p className="text-text-3">—</p>}
        </section>
      </Flex>
    </ProductSurface>
  );
}
