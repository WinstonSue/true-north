import { Tag } from '@sue/design-web-react';
import { usePluginRuntime } from '@true-north/plugin-sdk/renderer';

const SUCCESS = new Set(['done', 'booked', 'synced', 'linked', 'completed', 'paid']);
const DANGER = new Set(['cancelled', 'conflict', 'error']);
const PROGRESS = new Set(['booking', 'syncing', 'in_progress', 'upcoming']);

export function useTravelText() {
  return usePluginRuntime().locale.t;
}

export function travelError(t: (key: string) => string, error: unknown) {
  const raw = error instanceof Error ? error.message : 'travel.error.unknown';
  const translated = t(raw);
  return translated === raw && raw.startsWith('travel.') ? t('travel.error.unknown') : translated;
}

export function StatusTag(props: { status?: string }) {
  const t = useTravelText();
  const status = props.status || 'pending';
  const color = SUCCESS.has(status) ? 'success' : DANGER.has(status) ? 'error' : PROGRESS.has(status) ? 'processing' : 'default';
  return <Tag color={color}>{t(`travel.status.${status}`)}</Tag>;
}

export function kindLabel(t: (key: string) => string, kind: string) {
  return t(`travel.kind.${kind}`);
}
