import { useEffect } from 'react';
import { useAppState } from '@/state/AppStateContext';

export function useDocumentTitle(title: string, announce = true): void {
  const { announceRoute } = useAppState();

  useEffect(() => {
    const fullTitle = `${title} | AccessAble`;
    document.title = fullTitle;
    if (announce) {
      announceRoute(`Navigated to ${title}`);
    }
  }, [title, announce, announceRoute]);
}
