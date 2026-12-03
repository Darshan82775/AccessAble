import { useAppState } from '@/state/AppStateContext';

export function useToast() {
  const { toasts, pushToast, dismissToast } = useAppState();
  return { toasts, pushToast, dismissToast };
}
