import { useMemo } from 'react';
import { useRendererPlatform } from '@true-north/plugin-sdk/renderer';
import lazyload from '@/utils/lazyload';
import { PluginRuntimeFrame } from '@/plugin/PluginViewFrame';
import { useWorkbench } from './context';
import type { WorkbenchPluginResourceTab } from './context';
import styles from './style.module.less';

export function PluginResourceStage({ tab }: { tab: WorkbenchPluginResourceTab }) {
  const hubs = useRendererPlatform().hubs || [];
  const { updatePluginResourceLocation } = useWorkbench();
  const spec = useMemo(() => hubs.find((item) => item.pluginId === tab.pluginId), [hubs, tab.pluginId]);
  const Page = useMemo(() => (spec ? lazyload(spec.load) : null), [spec]);

  if (!spec || !Page) {
    return <p className={styles.toolStageError}>未知插件页：{tab.pluginId}</p>;
  }

  return (
    <div className={styles.pluginStage}>
      <PluginRuntimeFrame pluginId={tab.pluginId}>
        <Page
          location={tab.location}
          mode="workbench"
          navigate={(next) => updatePluginResourceLocation(tab.pluginId, next)}
        />
      </PluginRuntimeFrame>
    </div>
  );
}
