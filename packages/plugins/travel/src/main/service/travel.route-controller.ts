import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@true-north/plugin-sdk/main';
import type {
  CreateTripDraftVo,
  SyncRecordVo,
  UpdateTripVo,
  UpsertBookingVo,
  UpsertItineraryItemVo,
  UpsertTravelActionVo,
  UpsertTripCostVo,
} from '@true-north/vo';
import { travelService } from './travel.service';

@Controller('/travel')
export class TravelController {
  @Get('/trips', { description: '行程列表' })
  async list() {
    return { list: await travelService.list() };
  }

  @Get('/trips/:id', { description: '行程详情' })
  async detail(@Param('id') id: string) {
    return travelService.detail(id);
  }

  @Post('/trips', { description: '创建行程' })
  async create(@Body() body: CreateTripDraftVo) {
    return travelService.create(body);
  }

  @Put('/trips/:id', { description: '更新行程' })
  async update(@Param('id') id: string, @Body() body: UpdateTripVo) {
    return travelService.updateTrip(id, body);
  }

  @Get('/trips/:id/delete-preview', { description: '删除行程前的关联数量' })
  async deletePreview(@Param('id') id: string) {
    return travelService.deletePreview(id);
  }

  @Delete('/trips/:id', { description: '删除行程' })
  async deleteTrip(@Param('id') id: string) {
    return travelService.deleteTrip(id);
  }

  @Post('/trips/:id/items', { description: '新增日程' })
  async createItem(@Param('id') id: string, @Body() body: UpsertItineraryItemVo) {
    return travelService.createItem(id, body);
  }

  @Put('/items/:id', { description: '更新日程' })
  async updateItem(@Param('id') id: string, @Body() body: UpsertItineraryItemVo) {
    return travelService.updateItem(id, body);
  }

  @Post('/items/:id/move', { description: '调整日程顺序' })
  async moveItem(@Param('id') id: string, @Body() body: { direction?: 'up' | 'down' }) {
    return travelService.moveItem(id, body.direction === 'up' ? 'up' : 'down');
  }

  @Delete('/items/:id', { description: '删除日程' })
  async deleteItem(@Param('id') id: string) {
    return travelService.deleteItem(id);
  }

  @Post('/trips/:id/bookings', { description: '新增预订' })
  async createBooking(@Param('id') id: string, @Body() body: UpsertBookingVo) {
    return travelService.createBooking(id, body);
  }

  @Put('/bookings/:id', { description: '更新预订' })
  async updateBooking(@Param('id') id: string, @Body() body: UpsertBookingVo) {
    return travelService.updateBooking(id, body);
  }

  @Delete('/bookings/:id', { description: '删除预订' })
  async deleteBooking(@Param('id') id: string) {
    return travelService.deleteBooking(id);
  }

  @Post('/bookings/:id/templates', { description: '按预订类型生成准备事项' })
  async templates(@Param('id') id: string) {
    return travelService.applyBookingTemplates(id);
  }

  @Post('/trips/:id/actions', { description: '新增待办动作' })
  async createAction(@Param('id') id: string, @Body() body: UpsertTravelActionVo) {
    return travelService.createAction(id, body);
  }

  @Put('/actions/:id', { description: '更新待办动作' })
  async updateAction(@Param('id') id: string, @Body() body: UpsertTravelActionVo) {
    return travelService.updateAction(id, body);
  }

  @Delete('/actions/:id', { description: '删除待办动作' })
  async deleteAction(@Param('id') id: string) {
    return travelService.deleteAction(id);
  }

  @Post('/actions/:id/complete', { description: '完成本地待办动作' })
  async complete(@Param('id') id: string) {
    return travelService.completeLocal(id);
  }

  @Post('/actions/:id/prepare-todo', { description: '准备同步到成长待办' })
  async prepareTodo(@Param('id') id: string) {
    return travelService.prepareTodo(id);
  }

  @Post('/actions/:id/sync', { description: '记录待办同步结果' })
  async sync(@Param('id') id: string, @Body() body: SyncRecordVo) {
    return travelService.recordSync(id, body);
  }

  @Post('/trips/:id/costs', { description: '新增费用' })
  async createCost(@Param('id') id: string, @Body() body: UpsertTripCostVo) {
    return travelService.createCost(id, body);
  }

  @Put('/costs/:id', { description: '更新费用' })
  async updateCost(@Param('id') id: string, @Body() body: UpsertTripCostVo) {
    return travelService.updateCost(id, body);
  }

  @Delete('/costs/:id', { description: '删除费用' })
  async deleteCost(@Param('id') id: string) {
    return travelService.deleteCost(id);
  }

  @Post('/costs/:id/prepare-expense', { description: '准备记入账单' })
  async prepareExpense(@Param('id') id: string) {
    return travelService.prepareExpense(id);
  }

  @Post('/costs/:id/sync', { description: '记录账单同步结果' })
  async syncCost(@Param('id') id: string, @Body() body: SyncRecordVo) {
    return travelService.recordExpense(id, body);
  }

  @Get('/resolve', { description: '把子资源解析到行程' })
  async resolve(@Query() query?: { collection?: string; id?: string }) {
    if (!query?.collection || !query.id) return null;
    return travelService.resolve(query.collection, query.id);
  }
}
