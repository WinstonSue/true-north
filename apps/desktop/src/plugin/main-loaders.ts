import type { PluginDescriptor } from '@true-north/plugin-sdk';
import { FIRST_PARTY_PLUGIN_IDS, firstPartyPlugins, type FirstPartyPluginId } from './desktop-plugins';

export const firstPartyMainLoaders = {
  growth: () => import('@true-north/plugin-growth/main'),
  expense: () => import('@true-north/plugin-expense/main'),
  inventory: () => import('@true-north/plugin-inventory/main'),
  library: () => import('@true-north/plugin-library/main'),
  travel: () => import('@true-north/plugin-travel/main'),
  accounts: () => import('@true-north/plugin-accounts/main'),
} as const satisfies Record<FirstPartyPluginId, NonNullable<PluginDescriptor['loadMain']>>;

export function firstPartyMainDescriptors(): PluginDescriptor[] {
  return FIRST_PARTY_PLUGIN_IDS.map((pluginId) => ({
    manifest: firstPartyPlugins[pluginId].manifest,
    loadMain: firstPartyMainLoaders[pluginId],
  }));
}
