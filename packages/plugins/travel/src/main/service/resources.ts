import { pluginResourceUri } from '@true-north/plugin-contract';
import type { PluginResourceProvider } from '@true-north/plugin-sdk';
import { store } from '../storage';
import { BookingRecord, ItineraryItemRecord, TravelActionRecord, TripCostRecord, TripRecord } from './records';

function provider<T extends { id: string; title: string }>(
  collection: string,
  load: () => Promise<T[]>,
  readOne: (id: string) => Promise<T | null>,
  searchText: (row: T) => string,
): PluginResourceProvider {
  return {
    async list() {
      const rows = await load();
      return rows.map((row) => ({
        uri: pluginResourceUri('travel', collection, row.id),
        name: row.title,
        mimeType: 'application/json',
      }));
    },
    async read(uri) {
      const prefix = `tn://travel/${collection}/`;
      if (!uri.startsWith(prefix)) return null;
      const row = await readOne(uri.slice(prefix.length));
      if (!row) return null;
      return { uri, mimeType: 'application/json', text: JSON.stringify(row) };
    },
    async search(query) {
      const needle = query.trim().toLowerCase();
      const rows = await load();
      return rows
        .filter((row) => !needle || searchText(row).toLowerCase().includes(needle))
        .map((row) => ({
          uri: pluginResourceUri('travel', collection, row.id),
          name: row.title,
          mimeType: 'application/json',
        }));
    },
  };
}

export const travelTripResource = provider(
  'trips',
  () => store().getRepository(TripRecord).find(),
  (id) => store().getRepository(TripRecord).findOneBy({ id }),
  (row) => `${row.title} ${'destination' in row ? row.destination || '' : ''}`,
);

export const travelItineraryResource = provider(
  'itinerary-items',
  () => store().getRepository(ItineraryItemRecord).find(),
  (id) => store().getRepository(ItineraryItemRecord).findOneBy({ id }),
  (row) => row.title,
);

export const travelBookingResource = provider(
  'bookings',
  () => store().getRepository(BookingRecord).find(),
  (id) => store().getRepository(BookingRecord).findOneBy({ id }),
  (row) => row.title,
);

export const travelActionResource = provider(
  'actions',
  () => store().getRepository(TravelActionRecord).find(),
  (id) => store().getRepository(TravelActionRecord).findOneBy({ id }),
  (row) => row.title,
);

export const travelCostResource = provider(
  'costs',
  () => store().getRepository(TripCostRecord).find(),
  (id) => store().getRepository(TripCostRecord).findOneBy({ id }),
  (row) => row.title,
);
