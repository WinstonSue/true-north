import { defineMainImplementation, type PluginMainContext } from '@true-north/plugin-sdk';
import { travelManifest } from '../manifest';
import { bindTravelContext } from './context';
import { activateStorage, disposeStorage } from './storage';
import { TravelController } from './service/travel.route-controller';
import { suggestTripTool } from './service/ai';
import {
  travelActionResource,
  travelBookingResource,
  travelCostResource,
  travelItineraryResource,
  travelTripResource,
} from './service/resources';
import { completeActionFromTodoCommand, createTripCommand, restoreActionFromTodoCommand } from './service/workflow.commands';

export function createTravelMain() {
  return defineMainImplementation(travelManifest, {
    async activate(ctx: PluginMainContext) {
      await activateStorage(ctx.space);
      bindTravelContext(ctx);
      return {
        ipc: { travel: { controller: new TravelController() } },
        workflow: {
          commands: {
            createTrip: createTripCommand,
            completeActionFromTodo: completeActionFromTodoCommand,
            restoreActionFromTodo: restoreActionFromTodoCommand,
          },
        },
        ai: {
          mcp: {
            tools: { suggestTrip: suggestTripTool },
          },
        },
        resources: {
          trip: travelTripResource,
          itineraryItem: travelItineraryResource,
          booking: travelBookingResource,
          action: travelActionResource,
          cost: travelCostResource,
        },
      };
    },
    async dispose() {
      await disposeStorage();
    },
  });
}
