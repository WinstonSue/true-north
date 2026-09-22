import { Luggage } from 'lucide-react';
import { defineRendererImplementation, parsePluginResourceUri } from '@true-north/plugin-sdk';
import { travelManifest } from '../manifest';
import { bindPluginIpc } from '../client';
import { locationFromResource } from '../contract/index.ts';
import { suggestTripTool } from './contributions/suggest-trip';
import { travelLocales } from './locales';

export function createRenderer() {
  return defineRendererImplementation(travelManifest, {
    activate(ctx) {
      bindPluginIpc(ctx.ipc);
      return {
        icon: Luggage,
        locales: [travelLocales],
        hub: {
          load: () => import('./layout/TravelPage'),
        },
        workbench: {
          workspaces: {
            suggestTrip: suggestTripTool,
          },
        },
        openResource(uri) {
          const parsed = parsePluginResourceUri(uri);
          if (!parsed || parsed.pluginId !== 'travel') return null;
          const location = locationFromResource(parsed.collection, parsed.id);
          const params: Record<string, string> = { view: location.view };
          if (location.id) params.id = location.id;
          if (location.tab) params.tab = location.tab;
          if (location.collection) params.collection = location.collection;
          return { pluginId: 'travel', location: params };
        },
      };
    },
  });
}
