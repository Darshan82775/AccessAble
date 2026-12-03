import { useAppState } from '@/state/AppStateContext';

export function RouteAnnouncer() {
  const { routeAnnouncement } = useAppState();

  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only">
      {routeAnnouncement}
    </div>
  );
}
