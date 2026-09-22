import { definePluginManifest } from '@true-north/plugin-contract';
import { version } from '../package.json';
import { todoCompletionGraph } from './contract/todo-completion-graph.ts';

export const travelManifest = definePluginManifest({
  pluginId: 'travel',
  version,
  dependencies: ['growth', 'expense'],
  catalog: {
    nameKey: 'menu.travel',
    descriptionKey: 'travel.hub.description',
    categoryKey: 'plugins.category.builtin',
    keywords: ['travel', 'trip', 'itinerary', '旅游', '行程', '攻略', '机票', '酒店'],
    order: 50,
  },
  contributions: {
    ipc: { travel: {} },
    hub: {},
    resources: {
      trip: { uriTemplate: 'tn://travel/trips/{id}', mention: { labelKey: 'menu.travel', order: 50 } },
      itineraryItem: { uriTemplate: 'tn://travel/itinerary-items/{id}' },
      booking: { uriTemplate: 'tn://travel/bookings/{id}' },
      action: { uriTemplate: 'tn://travel/actions/{id}' },
      cost: { uriTemplate: 'tn://travel/costs/{id}' },
    },
    workbench: {
      workspaces: { suggestTrip: {} },
    },
    workflow: {
      events: {
        tripCreated: { payloadSchema: { type: 'object' } },
        actionCompleted: { payloadSchema: { type: 'object' } },
        actionRestored: { payloadSchema: { type: 'object' } },
      },
      commands: {
        createTrip: { inputSchema: { type: 'object' }, idempotent: true },
        completeActionFromTodo: {
          inputSchema: { type: 'object' },
          idempotent: true,
          compensate: 'restoreActionFromTodo',
        },
        restoreActionFromTodo: { inputSchema: { type: 'object' }, idempotent: true },
      },
      templates: {
        todoCompletionSync: {
          nameKey: 'workflow.template.travelTodoCompletion',
          descriptionKey: 'workflow.template.travelTodoCompletion.description',
          graph: todoCompletionGraph,
        },
      },
    },
    ai: {
      mcp: {
        tools: { suggestTrip: {} },
      },
    },
  },
});

export default travelManifest;
