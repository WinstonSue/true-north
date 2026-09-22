import type { PluginHubProps } from '@true-north/plugin-sdk';
import { usePluginRuntime } from '@true-north/plugin-sdk/renderer';
import { Tabs, type TabsProps } from '@sue/design-web-react';
import { transactionFocusId } from '../../shared/transaction-focus';
import { ExpensesProvider } from '../pages/context';
import TransactionFeature from '../pages/transaction';
import BudgetFeature from '../pages/budget';
import OverviewFeature from '../pages/overview';

const TABS = [
  { key: 'transaction', nameKey: 'menu.expense.transaction' },
  { key: 'budget', nameKey: 'menu.expense.budget' },
  { key: 'overview', nameKey: 'menu.expense.overview' },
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

export default function ExpensePage(props: PluginHubProps) {
  const { locale } = usePluginRuntime();
  const view = TABS.some((tab) => tab.key === props.location.view)
    ? (props.location.view as (typeof TABS)[number]['key'])
    : 'transaction';

  return (
    <ExpensesProvider>
      <Tabs
        activeKey={view}
        destroyOnHidden
        onChange={(key) => props.navigate({ view: key })}
        styles={pageTabsStyles}
        items={TABS.map((tab) => ({
          key: tab.key,
          label: locale.t(tab.nameKey),
          children:
            tab.key === 'transaction' ? (
              <TransactionFeature
                focusId={transactionFocusId(props.location)}
                onClearFocus={() => props.navigate({ view: 'transaction' })}
              />
            ) : tab.key === 'budget' ? (
              <BudgetFeature />
            ) : (
              <OverviewFeature />
            ),
        }))}
      />
    </ExpensesProvider>
  );
}
