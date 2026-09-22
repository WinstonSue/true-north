import { definePluginManifest } from '@true-north/plugin-contract';
import { version } from '../package.json';

export const accountsManifest = definePluginManifest({
  pluginId: 'accounts',
  version,
  catalog: {
    nameKey: 'menu.accounts',
    descriptionKey: 'accounts.hub.description',
    categoryKey: 'plugins.category.builtin',
    keywords: ['account', 'accounts', '账号', '账号管理', '密码提示'],
    order: 60,
  },
  contributions: {
    ipc: { entries: {} },
    hub: {},
  },
});

export default accountsManifest;
