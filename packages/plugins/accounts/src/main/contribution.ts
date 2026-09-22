import { defineMainImplementation, type PluginMainContext } from '@true-north/plugin-sdk';
import { accountsManifest } from '../manifest';
import { activateStorage, disposeStorage } from './storage';
import { AccountsController } from './service/account.route-controller';

export function createAccountsMain() {
  return defineMainImplementation(accountsManifest, {
    async activate(ctx: PluginMainContext) {
      await activateStorage(ctx.space);
      return {
        ipc: { entries: { controller: new AccountsController() } },
      };
    },
    async dispose() {
      await disposeStorage();
    },
  });
}
