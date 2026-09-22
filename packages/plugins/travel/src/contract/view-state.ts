import type { ViewStateCodec } from '@true-north/plugin-sdk';

export const TRIP_TABS = ['overview', 'itinerary', 'bookings', 'actions', 'costs'] as const;
export type TripTab = (typeof TRIP_TABS)[number];

export type TravelLocation = {
  view: 'trips' | 'trip' | 'linked';
  id?: string;
  tab?: TripTab;
  collection?: string;
};

function tabOf(value: string | undefined): TripTab {
  return TRIP_TABS.includes(value as TripTab) ? (value as TripTab) : 'overview';
}

export const travelViewCodec: ViewStateCodec<TravelLocation> = {
  decode(params) {
    if (params.view === 'linked') {
      return { view: 'linked', id: params.id || undefined, collection: params.collection || undefined };
    }
    if (params.view === 'trip' && params.id) {
      return { view: 'trip', id: params.id, tab: tabOf(params.tab) };
    }
    return { view: 'trips' };
  },
  encode(state) {
    const params: Record<string, string> = {};
    if (state.view === 'trips') return params;
    params.view = state.view;
    if (state.id) params.id = state.id;
    if (state.view === 'trip' && state.tab && state.tab !== 'overview') params.tab = state.tab;
    if (state.view === 'linked' && state.collection) params.collection = state.collection;
    return params;
  },
};

export function locationFromResource(collection: string, id?: string): TravelLocation {
  if (collection === 'trips' && id) return { view: 'trip', id, tab: 'overview' };
  if (!id) return { view: 'trips' };
  const tab =
    collection === 'itinerary-items'
      ? 'itinerary'
      : collection === 'bookings'
        ? 'bookings'
        : collection === 'actions'
          ? 'actions'
          : collection === 'costs'
            ? 'costs'
            : 'overview';
  return { view: 'linked', id, collection, tab };
}
