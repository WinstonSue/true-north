import { Button, Empty, Flex, Modal, Spin, Tabs, message, type TabsProps } from '@sue/design-web-react';
import type { PluginHubProps } from '@true-north/plugin-sdk';
import { ChevronLeft } from 'lucide-react';
import { TRIP_TABS, type TripTab } from '../../contract/index.ts';
import { TravelController } from '../../client';
import ActionsPanel from './ActionsPanel';
import BookingsPanel from './BookingsPanel';
import CostsPanel from './CostsPanel';
import ItineraryPanel from './ItineraryPanel';
import Overview from './Overview';
import { StatusTag, travelError, useTravelText } from './status';
import { useTrip } from './use-trip';
import styles from './TripDetail.module.less';

const pageTabsStyles: TabsProps['styles'] = {
  root: {
    height: '100%',
    minWidth: 0,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  body: { flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden' },
  content: { flex: 1, height: '100%', minWidth: 0, minHeight: 0, overflow: 'hidden' },
};

export default function TripDetail(props: {
  id: string;
  tab?: string;
  navigate: PluginHubProps['navigate'];
}) {
  const t = useTravelText();
  const { detail, loading, error, reload } = useTrip(props.id);
  const tab = TRIP_TABS.includes(props.tab as TripTab) ? (props.tab as TripTab) : 'overview';

  const remove = async () => {
    const preview = await TravelController.deletePreview(props.id);
    Modal.confirm({
      title: t('travel.delete.title'),
      content: `${t('travel.delete.keep')} ${preview?.linkedTodoCount || 0} / ${preview?.linkedExpenseCount || 0}`,
      okText: t('travel.action.keepExternal'),
      okButtonProps: { danger: true },
      onOk: async () => {
        await TravelController.deleteTrip(props.id);
        props.navigate({ view: 'trips' });
      },
    });
  };

  if (loading && !detail) {
    return (
      <Flex container="full" align="center" justify="center">
        <Spin />
      </Flex>
    );
  }
  if (!detail) {
    return (
      <Flex container="full" align="center" justify="center">
        <Empty description={error || t('travel.error.missing')} />
      </Flex>
    );
  }

  const panels = {
    overview: <Overview detail={detail} />,
    itinerary: <ItineraryPanel detail={detail} reload={reload} />,
    bookings: <BookingsPanel detail={detail} reload={reload} />,
    actions: <ActionsPanel detail={detail} reload={reload} />,
    costs: <CostsPanel detail={detail} reload={reload} />,
  };

  return (
    <Tabs
      activeKey={tab}
      destroyOnHidden
      onChange={(key) => props.navigate({ view: 'trip', id: props.id, tab: key })}
      tabBarExtraContent={
        <Button danger onClick={() => void remove().catch((cause) => message.error(travelError(t, cause)))}>
          {t('travel.action.delete')}
        </Button>
      }
      styles={pageTabsStyles}
      items={TRIP_TABS.map((key) => ({
        key,
        label: t(`travel.tab.${key}`),
        children: (
          <Flex vertical container="full">
            <Flex container="fixed" align="center" gap={8} className={`w-full ${styles.header}`}>
              <Button type="text" icon={<ChevronLeft size={16} />} onClick={() => props.navigate({ view: 'trips' })}>
                {t('travel.action.back')}
              </Button>
              <h1 className={styles.title}>
                {detail.title}{detail.destination ? ` · ${detail.destination}` : ''} <StatusTag status={detail.status} />
              </h1>
            </Flex>
            <Flex vertical container="fill" className="overflow-auto">
              {error ? <p className="px-5 text-text-3">{error}</p> : null}
              {panels[key]}
            </Flex>
          </Flex>
        ),
      }))}
    />
  );
}
