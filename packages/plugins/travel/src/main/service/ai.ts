import { z } from 'zod';
import type { AgentTool } from '@true-north/plugin-sdk';
import { travelIds } from '../../contract/index.ts';
import { normalizeSuggestTrip } from '../../shared/domain.ts';

const itemSchema = z.object({
  key: z.string().optional(),
  kind: z.enum(['transport', 'stay', 'attraction', 'meal', 'activity', 'free']),
  title: z.string().min(1),
  startAt: z.string().optional(),
  endAt: z.string().optional(),
  location: z.string().optional(),
  description: z.string().optional(),
});

const schema = z.object({
  title: z.string().min(1),
  destination: z.string().optional(),
  startDate: z.string(),
  endDate: z.string(),
  timeZone: z.string().optional(),
  notes: z.string().optional(),
  items: z.array(itemSchema).optional(),
  bookings: z
    .array(
      z.object({
        key: z.string().optional(),
        itineraryKey: z.string().optional(),
        kind: z.enum(['flight', 'train', 'hotel', 'ticket', 'car', 'other']),
        title: z.string().min(1),
        provider: z.string().optional(),
        bookingDeadline: z.string().optional(),
        status: z.enum(['needed', 'booking', 'booked', 'cancelled']).optional(),
        notes: z.string().optional(),
      }),
    )
    .optional(),
  actions: z
    .array(
      z.object({
        title: z.string().min(1),
        description: z.string().optional(),
        itineraryKey: z.string().optional(),
        bookingKey: z.string().optional(),
        scheduleMode: z.enum(['absolute', 'relative']),
        absoluteDueAt: z.string().optional(),
        anchorType: z.enum(['trip', 'itinerary']).optional(),
        anchorKey: z.string().optional(),
        anchorPoint: z.enum(['start', 'end']).optional(),
        offsetMinutes: z.number().optional(),
        completionEffect: z.enum(['action_only', 'complete_itinerary', 'mark_booking_booked']).optional(),
      }),
    )
    .optional(),
  costs: z
    .array(
      z.object({
        title: z.string().min(1),
        amount: z.number().positive(),
        occurredAt: z.string().optional(),
        itineraryKey: z.string().optional(),
        bookingKey: z.string().optional(),
      }),
    )
    .optional(),
});

export const suggestTripTool: AgentTool = {
  name: 'suggest_trip',
  description:
    '把粘贴的旅游攻略、聊天记录或订单摘要理解成可审阅的行程草稿。不要创建行程、待办或账单。费用只能是预计金额。机票、火车票、酒店和门票只作为预订草稿，不查询实时票价或订单平台。',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      destination: { type: 'string' },
      startDate: { type: 'string', description: 'YYYY-MM-DD' },
      endDate: { type: 'string', description: 'YYYY-MM-DD' },
      timeZone: { type: 'string' },
      notes: { type: 'string' },
      items: { type: 'array' },
      bookings: { type: 'array' },
      actions: { type: 'array' },
      costs: { type: 'array', description: '只记录预计费用，不能标记已支付或已入账。' },
    },
    required: ['title', 'startDate', 'endDate'],
  },
  schema,
  async execute(args, ctx) {
    const parsed = schema.parse(args);
    const normalized = normalizeSuggestTrip(parsed);
    if (!normalized.ok) {
      return JSON.stringify({ ok: false, reason: 'reason' in normalized ? normalized.reason : 'travel.error.unknown' });
    }
    const workspaceId = ctx.appendWorkspace({
      type: 'workspace',
      workspaceKey: travelIds.workspace,
      payload: normalized.value,
    });
    return JSON.stringify({
      ok: true,
      workspaceId,
      nodeId: workspaceId,
      hint: '行程草稿已写入工作台，等待用户确认。不要声称已经创建行程、待办或账单。',
    });
  },
};
