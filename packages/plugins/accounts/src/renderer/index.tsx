import { KeyRound } from 'lucide-react';
import { defineRendererImplementation } from '@true-north/plugin-sdk';
import { accountsManifest } from '../manifest';
import { bindPluginIpc } from '../client';
import { accountsLocales } from './locales';

export function createRenderer() {
  return defineRendererImplementation(accountsManifest, {
    activate(ctx) {
      bindPluginIpc(ctx.ipc);
      return {
        icon: KeyRound,
        locales: [accountsLocales],
        hub: {
          load: () => import('./layout/AccountsPage'),
        },
      };
    },
  });
}
