import type {
  CreateTripDraftVo,
  PreparedExpenseLinkVo,
  PreparedTodoLinkVo,
  SyncRecordVo,
  TravelActionVo,
  TripCostVo,
  TripDeletePreviewVo,
  TripDetailVo,
  TripSummaryVo,
  UpdateTripVo,
  UpsertBookingVo,
  UpsertItineraryItemVo,
  UpsertTravelActionVo,
  UpsertTripCostVo,
} from '@true-north/vo';
import { pluginIpc } from './port';

export default class TravelController {
  static list() {
    return pluginIpc().get<{ list: TripSummaryVo[] }>('/travel/trips');
  }

  static detail(id: string) {
    return pluginIpc().get<TripDetailVo | null>(`/travel/trips/${id}`);
  }

  static create(body: CreateTripDraftVo) {
    return pluginIpc().post<TripDetailVo>('/travel/trips', body);
  }

  static update(id: string, body: UpdateTripVo) {
    return pluginIpc().put<TripDetailVo | null>(`/travel/trips/${id}`, body);
  }

  static deletePreview(id: string) {
    return pluginIpc().get<TripDeletePreviewVo>(`/travel/trips/${id}/delete-preview`);
  }

  static deleteTrip(id: string) {
    return pluginIpc().remove<boolean>(`/travel/trips/${id}`);
  }

  static createItem(tripId: string, body: UpsertItineraryItemVo) {
    return pluginIpc().post<TripDetailVo | null>(`/travel/trips/${tripId}/items`, body);
  }

  static updateItem(id: string, body: UpsertItineraryItemVo) {
    return pluginIpc().put<TripDetailVo | null>(`/travel/items/${id}`, body);
  }

  static moveItem(id: string, direction: 'up' | 'down') {
    return pluginIpc().post<TripDetailVo | null>(`/travel/items/${id}/move`, { direction });
  }

  static deleteItem(id: string) {
    return pluginIpc().remove<TripDetailVo | null>(`/travel/items/${id}`);
  }

  static createBooking(tripId: string, body: UpsertBookingVo) {
    return pluginIpc().post<TripDetailVo | null>(`/travel/trips/${tripId}/bookings`, body);
  }

  static updateBooking(id: string, body: UpsertBookingVo) {
    return pluginIpc().put<TripDetailVo | null>(`/travel/bookings/${id}`, body);
  }

  static deleteBooking(id: string) {
    return pluginIpc().remove<TripDetailVo | null>(`/travel/bookings/${id}`);
  }

  static applyTemplates(id: string) {
    return pluginIpc().post<TripDetailVo | null>(`/travel/bookings/${id}/templates`);
  }

  static createAction(tripId: string, body: UpsertTravelActionVo) {
    return pluginIpc().post<TripDetailVo | null>(`/travel/trips/${tripId}/actions`, body);
  }

  static updateAction(id: string, body: UpsertTravelActionVo) {
    return pluginIpc().put<TripDetailVo | null>(`/travel/actions/${id}`, body);
  }

  static deleteAction(id: string) {
    return pluginIpc().remove<TripDetailVo | null>(`/travel/actions/${id}`);
  }

  static completeLocal(id: string) {
    return pluginIpc().post<TripDetailVo | null>(`/travel/actions/${id}/complete`);
  }

  static prepareTodo(id: string) {
    return pluginIpc().post<PreparedTodoLinkVo>(`/travel/actions/${id}/prepare-todo`);
  }

  static syncAction(id: string, body: SyncRecordVo) {
    return pluginIpc().post<TravelActionVo>(`/travel/actions/${id}/sync`, body);
  }

  static createCost(tripId: string, body: UpsertTripCostVo) {
    return pluginIpc().post<TripDetailVo | null>(`/travel/trips/${tripId}/costs`, body);
  }

  static updateCost(id: string, body: UpsertTripCostVo) {
    return pluginIpc().put<TripDetailVo | null>(`/travel/costs/${id}`, body);
  }

  static deleteCost(id: string) {
    return pluginIpc().remove<TripDetailVo | null>(`/travel/costs/${id}`);
  }

  static prepareExpense(id: string) {
    return pluginIpc().post<PreparedExpenseLinkVo>(`/travel/costs/${id}/prepare-expense`);
  }

  static syncCost(id: string, body: SyncRecordVo) {
    return pluginIpc().post<TripCostVo>(`/travel/costs/${id}/sync`, body);
  }

  static resolve(collection: string, id: string) {
    return pluginIpc().get<{ tripId: string; tab: string } | null>('/travel/resolve', { collection, id });
  }
}
