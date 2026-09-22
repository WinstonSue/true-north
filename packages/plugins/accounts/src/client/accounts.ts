import type {
  AccountEntryDetailVo,
  AccountEntryFilterOptionsVo,
  AccountEntryFilterVo,
  AccountEntryListVo,
  CreateAccountEntryVo,
  UpdateAccountEntryVo,
} from '@true-north/vo';
import { pluginIpc } from './port';

export default class AccountsController {
  static list(query?: AccountEntryFilterVo) {
    return pluginIpc().get<AccountEntryListVo>('/entries', query);
  }

  static options() {
    return pluginIpc().get<AccountEntryFilterOptionsVo>('/entries/options');
  }

  static detail(id: string) {
    return pluginIpc().get<AccountEntryDetailVo>(`/entries/${id}`);
  }

  static create(body: CreateAccountEntryVo) {
    return pluginIpc().post<AccountEntryDetailVo>('/entries', body);
  }

  static update(id: string, body: UpdateAccountEntryVo) {
    return pluginIpc().put<AccountEntryDetailVo>(`/entries/${id}`, body);
  }

  static remove(id: string) {
    return pluginIpc().remove<boolean>(`/entries/${id}`);
  }
}
