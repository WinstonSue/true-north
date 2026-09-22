import { Alert, Button, Checkbox, Drawer, Flex, Form, Input, message } from '@sue/design-web-react';
import { useEffect, useState } from 'react';
import { ProductSurface } from '@ylib/product-surface-react';
import { productRef } from '@ylib/product-server';
import { usePluginRuntime } from '@true-north/plugin-sdk/renderer';
import type { AccountEntryDetailVo, AccountEntrySummaryVo, CreateAccountEntryVo, UpdateAccountEntryVo } from '@true-north/vo';
import { AccountsController } from '../../client';

type EditorMode =
  | { kind: 'create' }
  | { kind: 'view'; summary: AccountEntrySummaryVo }
  | { kind: 'edit'; summary: AccountEntrySummaryVo };

type FormValues = {
  platform?: string;
  account?: string;
  loginUrl?: string;
  tags?: string;
  passwordHint?: string;
};

function tagsOf(value?: string) {
  return (value || '')
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function AccountEditor(props: {
  mode: EditorMode | null;
  onClose: () => void;
  onSaved: (created: boolean) => Promise<void>;
}) {
  const { locale } = usePluginRuntime();
  const t = locale.t;
  const [form] = Form.useForm<FormValues>();
  const [detail, setDetail] = useState<AccountEntryDetailVo | null>(null);
  const [hintVisible, setHintVisible] = useState(false);
  const [hintTouched, setHintTouched] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const open = Boolean(props.mode);
  const hint = Form.useWatch('passwordHint', form) || '';

  useEffect(() => {
    if (!props.mode) {
      setDetail(null);
      setHintVisible(false);
      setHintTouched(false);
      setConfirmed(false);
      setError(undefined);
      form.resetFields();
      return;
    }
    if (props.mode.kind === 'create') {
      form.setFieldsValue({ platform: '', account: '', loginUrl: '', tags: '', passwordHint: '' });
      return;
    }
    form.setFieldsValue({
      platform: props.mode.summary.platform,
      account: props.mode.summary.account,
      loginUrl: props.mode.summary.loginUrl || '',
      tags: props.mode.summary.tags.join(', '),
      passwordHint: '',
    });
    if (props.mode.kind === 'edit') {
      void AccountsController.detail(props.mode.summary.id).then((next) => {
        setDetail(next || null);
        form.setFieldValue('passwordHint', next?.passwordHint || '');
      }).catch((cause) => setError(cause instanceof Error ? cause.message : 'accounts.error.unknownError'));
    }
  }, [form, props.mode]);

  const showHint = async () => {
    if (props.mode?.kind !== 'view') return;
    if (hintVisible) {
      setHintVisible(false);
      setDetail(null);
      return;
    }
    try {
      const next = await AccountsController.detail(props.mode.summary.id);
      setDetail(next || null);
      setHintVisible(true);
      setError(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'accounts.error.unknownError');
    }
  };

  const save = async () => {
    if (!props.mode || props.mode.kind === 'view') return;
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const passwordHint = values.passwordHint?.trim() || '';
    if (passwordHint && !confirmed) {
      setError('accounts.error.confirm');
      return;
    }
    const shared: CreateAccountEntryVo = {
      platform: values.platform || '',
      account: values.account || '',
      loginUrl: values.loginUrl?.trim() || '',
      tags: tagsOf(values.tags),
    };
    setSaving(true);
    try {
      if (props.mode.kind === 'create') {
        await AccountsController.create({ ...shared, passwordHint: passwordHint || undefined });
      } else {
        const body: UpdateAccountEntryVo = { ...shared };
        if (hintTouched) body.passwordHint = passwordHint;
        await AccountsController.update(props.mode.summary.id, body);
      }
      message.success(t('accounts.saved'));
      setError(undefined);
      await props.onSaved(props.mode.kind === 'create');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'accounts.error.unknownError');
    } finally {
      setSaving(false);
    }
  };

  const title = props.mode?.kind === 'edit'
    ? t('accounts.editor.edit')
    : props.mode?.kind === 'view'
      ? t('accounts.editor.view')
      : t('accounts.editor.create');

  return (
    <Drawer
      open={open}
      title={title}
      size={480}
      destroyOnHidden
      onClose={props.onClose}
    >
      <ProductSurface id={productRef('accounts.view.editor')}>
        <Flex vertical gap={12}>
          <Alert type="warning" showIcon title={t('accounts.hint.alert')} />
          {error ? <Alert type="error" showIcon title={t(error.startsWith('accounts.') ? error : 'accounts.error.unknownError')} /> : null}
          {props.mode?.kind === 'view' ? (
            <Flex vertical gap={8}>
              <strong>{props.mode.summary.platform}</strong>
              <span>{props.mode.summary.account}</span>
              <span className="text-text-3">{props.mode.summary.loginUrl || '—'}</span>
              <span>{props.mode.summary.tags.join(' / ') || '—'}</span>
              <div>
                <div className="text-text-3">{t('accounts.field.hint')}</div>
                <p>{hintVisible ? detail?.passwordHint || '—' : t('accounts.hint.unread')}</p>
                <Button onClick={() => void showHint()}>{t(hintVisible ? 'accounts.action.hideHint' : 'accounts.action.showHint')}</Button>
              </div>
            </Flex>
          ) : (
            <Form form={form} layout="vertical">
              <Form.Item name="platform" label={t('accounts.field.platform')} rules={[{ required: true }]}>
                <Input maxLength={80} />
              </Form.Item>
              <Form.Item name="account" label={t('accounts.field.account')} rules={[{ required: true }]}>
                <Input maxLength={255} />
              </Form.Item>
              <Form.Item name="loginUrl" label={t('accounts.field.url')}>
                <Input maxLength={2048} />
              </Form.Item>
              <Form.Item name="tags" label={t('accounts.field.tags')} extra={t('accounts.field.tagsHelp')}>
                <Input />
              </Form.Item>
              <Form.Item name="passwordHint" label={t('accounts.field.hint')}>
                <Input.TextArea
                  rows={4}
                  maxLength={500}
                  onChange={() => {
                    setHintTouched(true);
                    setConfirmed(false);
                  }}
                />
              </Form.Item>
              {hint.trim() ? (
                <Checkbox checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}>
                  {t('accounts.hint.confirm')}
                </Checkbox>
              ) : null}
            </Form>
          )}
          {props.mode && props.mode.kind !== 'view' ? (
            <Flex justify="end" gap={8}>
              <Button onClick={props.onClose}>{t('accounts.action.cancel')}</Button>
              <Button type="primary" loading={saving} onClick={() => void save()}>{t('accounts.action.save')}</Button>
            </Flex>
          ) : null}
        </Flex>
      </ProductSurface>
    </Drawer>
  );
}
