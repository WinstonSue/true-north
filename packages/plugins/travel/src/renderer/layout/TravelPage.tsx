import { useEffect, useState } from 'react';
import { Flex, Spin } from '@sue/design-web-react';
import type { PluginHubProps } from '@true-north/plugin-sdk';
import { travelViewCodec } from '../../contract/index.ts';
import { TravelController } from '../../client';
import TripDetail from '../features/TripDetail';
import TripList from '../features/TripList';

export default function TravelPage(props: PluginHubProps) {
  const location = travelViewCodec.decode(props.location);
  const [redirecting, setRedirecting] = useState(location.view === 'linked');

  useEffect(() => {
    if (location.view !== 'linked' || !location.collection || !location.id) return;
    let cancelled = false;
    void TravelController.resolve(location.collection, location.id).then((found) => {
      if (cancelled) return;
      setRedirecting(false);
      if (found) props.navigate({ view: 'trip', id: found.tripId, tab: found.tab });
      else props.navigate({ view: 'trips' });
    });
    return () => {
      cancelled = true;
    };
  }, [location.collection, location.id, location.view, props]);

  if (location.view === 'linked') {
    return (
      <Flex container="full" align="center" justify="center">
        <Spin />
      </Flex>
    );
  }
  if (location.view === 'trip' && location.id) {
    return <TripDetail id={location.id} tab={location.tab} navigate={props.navigate} />;
  }
  return <TripList navigate={props.navigate} />;
}
