import type { PluginHubProps } from '@true-north/plugin-sdk';
import { usePluginRuntime } from '@true-north/plugin-sdk/renderer';
import { Tabs, type TabsProps } from '@sue/design-web-react';
import ItemsFeature from '../features/items';
import LocationsFeature from '../features/locations';
import MovementsFeature from '../features/movements';

const TABS = [
  { key: 'items', nameKey: 'menu.inventory.items' },
  { key: 'locations', nameKey: 'menu.inventory.locations' },
  { key: 'movements', nameKey: 'menu.inventory.movements' },
] as const;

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

export default function InventoryPage(props: PluginHubProps) {
  const { locale } = usePluginRuntime();
  const view = TABS.some((tab) => tab.key === props.location.view)
    ? (props.location.view as (typeof TABS)[number]['key'])
    : 'items';

  return (
    <Tabs
      activeKey={view}
      destroyOnHidden
      onChange={(key) => props.navigate({ view: key })}
      styles={pageTabsStyles}
      items={TABS.map((tab) => ({
        key: tab.key,
        label: locale.t(tab.nameKey),
        children:
          tab.key === 'items' ? <ItemsFeature /> : tab.key === 'locations' ? <LocationsFeature /> : <MovementsFeature />,
      }))}
    />
  );
}
