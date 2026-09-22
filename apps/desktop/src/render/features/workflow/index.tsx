import { useLocation, useNavigate } from 'react-router-dom';
import { Tabs, type TabsProps } from '@sue/design-web-react';
import { ProductSurface } from '@ylib/product-surface-react';
import { productRef } from '@ylib/product-server';
import { DefinitionEditor } from './DefinitionEditor';
import { DefinitionList } from './DefinitionList';
import { AssociationList } from './AssociationList';
import { RunList } from './RunList';
import { IssuesPage } from './IssuesPage';
import { EventTimeline } from '@/plugin/EventTimeline';
import useLocale from '@/utils/useLocale';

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

export default function WorkflowPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const t = useLocale();
  if (location.pathname.startsWith('/workflow/definitions/')) {
    return <DefinitionEditor />;
  }
  const tab = new URLSearchParams(location.search).get('tab') || 'definitions';
  return (
    <ProductSurface id={productRef('workflow.view.page')}>
      <Tabs
        activeKey={tab}
        destroyOnHidden
        onChange={(key) => navigate(`/workflow?tab=${key}`)}
        styles={pageTabsStyles}
        items={[
          { key: 'definitions', label: t['workflow.tab.definitions'] || '定义', children: <DefinitionList /> },
          { key: 'associations', label: t['workflow.tab.associations'] || '关联', children: <AssociationList /> },
          { key: 'runs', label: t['workflow.tab.runs'] || '运行', children: <RunList /> },
          { key: 'issues', label: t['workflow.tab.issues'] || '问题', children: <IssuesPage /> },
          { key: 'events', label: t['workflow.tab.events'] || '事件', children: <EventTimeline embedded /> },
        ]}
      />
    </ProductSurface>
  );
}
