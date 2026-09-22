import { useCallback, useEffect, useState } from 'react';
import type { TripDetailVo } from '@true-north/vo';
import { TravelController } from '../../client';
import { travelError, useTravelText } from './status';

export function useTrip(id: string) {
  const t = useTravelText();
  const [detail, setDetail] = useState<TripDetailVo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const next = await TravelController.detail(id);
      setDetail(next || null);
      setError(next ? undefined : t('travel.error.missing'));
    } catch (cause) {
      setError(travelError(t, cause));
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { detail, loading, error, reload };
}
