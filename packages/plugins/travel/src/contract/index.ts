import { contributionKey, pluginResourceUri } from '@true-north/plugin-contract';

export { TRIP_TABS, travelViewCodec, locationFromResource, type TripTab, type TravelLocation as TravelViewLocation } from './view-state.ts';

export const TRAVEL_PLUGIN_ID = 'travel';
export const TRAVEL_TEMPLATE_KEY = 'travel.todoCompletionSync';
export const TODO_COMPLETION_TEMPLATE = TRAVEL_TEMPLATE_KEY;

export const travelIds = {
  resources: {
    trip: contributionKey(TRAVEL_PLUGIN_ID, 'trip'),
    itineraryItem: contributionKey(TRAVEL_PLUGIN_ID, 'itineraryItem'),
    booking: contributionKey(TRAVEL_PLUGIN_ID, 'booking'),
    action: contributionKey(TRAVEL_PLUGIN_ID, 'action'),
    cost: contributionKey(TRAVEL_PLUGIN_ID, 'cost'),
  },
  commands: {
    createTrip: contributionKey(TRAVEL_PLUGIN_ID, 'createTrip'),
    completeActionFromTodo: contributionKey(TRAVEL_PLUGIN_ID, 'completeActionFromTodo'),
    restoreActionFromTodo: contributionKey(TRAVEL_PLUGIN_ID, 'restoreActionFromTodo'),
  },
  workspace: contributionKey(TRAVEL_PLUGIN_ID, 'suggestTrip'),
} as const;

export const travelCollections = {
  trips: 'trips',
  items: 'itinerary-items',
  bookings: 'bookings',
  actions: 'actions',
  costs: 'costs',
} as const;

export function travelUri(collection: string, id: string) {
  return pluginResourceUri(TRAVEL_PLUGIN_ID, collection, id);
}

export const TRAVEL_TABS = ['overview', 'itinerary', 'bookings', 'actions', 'costs'] as const;
export type TravelTab = (typeof TRAVEL_TABS)[number];

export type TravelLocation = {
  view: 'trips' | 'trip';
  id?: string;
  tab?: TravelTab;
};

export function decodeTravelLocation(params: Record<string, string | undefined>): TravelLocation {
  if (params.view === 'trip' && params.id) {
    const tab = TRAVEL_TABS.includes(params.tab as TravelTab) ? (params.tab as TravelTab) : 'overview';
    return { view: 'trip', id: params.id, tab };
  }
  return { view: 'trips' };
}

export function encodeTravelLocation(state: TravelLocation): Record<string, string> {
  if (state.view === 'trip' && state.id) {
    const params: Record<string, string> = { view: 'trip', id: state.id };
    if (state.tab && state.tab !== 'overview') params.tab = state.tab;
    return params;
  }
  return { view: 'trips' };
}

export function locationFromTravelUri(uri: string): Record<string, string> | null {
  const parsed = uri.match(/^tn:\/\/travel\/([^/]+)(?:\/(.+))?$/);
  if (!parsed) return null;
  const [, collection, id] = parsed;
  if (!id) return { view: 'trips' };
  if (collection === 'trips') return encodeTravelLocation({ view: 'trip', id, tab: 'overview' });
  const tab = collection === 'itinerary-items'
    ? 'itinerary'
    : collection === 'bookings'
      ? 'bookings'
      : collection === 'actions'
        ? 'actions'
        : collection === 'costs'
          ? 'costs'
          : null;
  if (!tab) return null;
  return { view: 'linked', collection, id, tab };
}
