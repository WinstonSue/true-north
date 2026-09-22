import { PluginCommandLedger } from '@true-north/plugin-sdk/main';
import { BookingRecord, ItineraryItemRecord, TravelActionRecord, TripCostRecord, TripRecord } from './service/records';

export const travelEntities = [TripRecord, ItineraryItemRecord, BookingRecord, TravelActionRecord, TripCostRecord, PluginCommandLedger];
