import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { fetchBackendHealth } from '@/services/healthService';
import { useAuth } from '@/state/AuthContext';
import type { BackendHealthStatus } from '@/types/api';
import type { ToastItem, ToastVariant, UserPreferences } from '@/types/ui';

const PREFS_STORAGE_KEY = 'accessable.preferences.v1';
const WORKSPACE_CTX_STORAGE_KEY = 'accessable.workspaceContext.v1';

interface PersistedWorkspaceContext {
  userId: string | null;
  projectId: string | null;
  assessmentId: string | null;
}

const DEFAULT_PREFERENCES: UserPreferences = {
  reducedMotionOverride: false,
  compactDensity: false,
  defaultWcagTarget: '2.2-AA',
  emailDigestEnabled: false,
  requireVerificationBeforePr: true,
};

function loadPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    return { ...DEFAULT_PREFERENCES, ...(JSON.parse(raw) as Partial<UserPreferences>) };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function loadPersistedWorkspaceContext(): PersistedWorkspaceContext {
  try {
    const raw = localStorage.getItem(WORKSPACE_CTX_STORAGE_KEY);
    if (!raw) return { userId: null, projectId: null, assessmentId: null };
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceContext>;
    return {
      userId: parsed.userId ?? null,
      projectId: parsed.projectId ?? null,
      assessmentId: parsed.assessmentId ?? null,
    };
  } catch {
    return { userId: null, projectId: null, assessmentId: null };
  }
}

function savePersistedWorkspaceContext(ctx: PersistedWorkspaceContext) {
  try {
    localStorage.setItem(WORKSPACE_CTX_STORAGE_KEY, JSON.stringify(ctx));
  } catch {
    // Ignore storage quota errors
  }
}

export interface AppStateContextValue {
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;
  activeAssessmentId: string | null;
  setActiveAssessmentId: (id: string | null) => void;
  setWorkspaceContext: (projectId: string | null, assessmentId: string | null) => void;
  contextRevision: number;
  bumpContextRevision: () => void;
  backendHealth: BackendHealthStatus;
  refreshBackendHealth: () => Promise<void>;
  preferences: UserPreferences;
  updatePreferences: (patch: Partial<UserPreferences>) => void;
  toasts: ToastItem[];
  pushToast: (toast: { title: string; description?: string; variant?: ToastVariant }) => void;
  dismissToast: (id: string) => void;
  routeAnnouncement: string;
  announceRoute: (message: string) => void;
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const initialCtx = useMemo(() => loadPersistedWorkspaceContext(), []);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [activeProjectId, setActiveProjectIdState] = useState<string | null>(initialCtx.projectId);
  const [activeAssessmentId, setActiveAssessmentIdState] = useState<string | null>(
    initialCtx.assessmentId,
  );
  const [contextRevision, setContextRevision] = useState(0);
  const [preferences, setPreferences] = useState<UserPreferences>(loadPreferences);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [routeAnnouncement, setRouteAnnouncement] = useState('');
  const [backendHealth, setBackendHealth] = useState<BackendHealthStatus>({
    apiGateway: 'not_configured',
    supabaseDatabase: 'not_configured',
    supabaseAuth: 'not_configured',
    supabaseStorage: 'not_configured',
    playwrightWorker: 'not_configured',
    geminiService: 'not_configured',
    githubApp: 'not_configured',
  });

  // Prevent cross-user leakage when signing out or switching accounts
  useEffect(() => {
    if (authLoading) return;
    const saved = loadPersistedWorkspaceContext();
    if (!user) {
      if (activeProjectId !== null || activeAssessmentId !== null) {
        setActiveProjectIdState(null);
        setActiveAssessmentIdState(null);
        savePersistedWorkspaceContext({ userId: null, projectId: null, assessmentId: null });
      }
      return;
    }

    if (saved.userId && saved.userId !== user.id) {
      setActiveProjectIdState(null);
      setActiveAssessmentIdState(null);
      savePersistedWorkspaceContext({ userId: user.id, projectId: null, assessmentId: null });
    } else if (!saved.userId) {
      savePersistedWorkspaceContext({
        userId: user.id,
        projectId: activeProjectId,
        assessmentId: activeAssessmentId,
      });
    }
  }, [user, authLoading, activeProjectId, activeAssessmentId]);

  const setActiveProjectId = useCallback(
    (id: string | null) => {
      setActiveProjectIdState(id);
      savePersistedWorkspaceContext({
        userId: user?.id ?? null,
        projectId: id,
        assessmentId: activeAssessmentId,
      });
    },
    [user?.id, activeAssessmentId],
  );

  const setActiveAssessmentId = useCallback(
    (id: string | null) => {
      setActiveAssessmentIdState(id);
      savePersistedWorkspaceContext({
        userId: user?.id ?? null,
        projectId: activeProjectId,
        assessmentId: id,
      });
    },
    [user?.id, activeProjectId],
  );

  const setWorkspaceContext = useCallback(
    (projectId: string | null, assessmentId: string | null) => {
      setActiveProjectIdState(projectId);
      setActiveAssessmentIdState(assessmentId);
      savePersistedWorkspaceContext({
        userId: user?.id ?? null,
        projectId,
        assessmentId,
      });
    },
    [user?.id],
  );

  const bumpContextRevision = useCallback(() => {
    setContextRevision((r) => r + 1);
  }, []);

  const refreshBackendHealth = useCallback(async () => {
    const status = await fetchBackendHealth();
    setBackendHealth(status);
  }, []);

  useEffect(() => {
    void refreshBackendHealth();
  }, [refreshBackendHealth]);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => !prev);
  }, []);

  const updatePreferences = useCallback((patch: Partial<UserPreferences>) => {
    setPreferences((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    ({
      title,
      description,
      variant = 'info',
    }: {
      title: string;
      description?: string;
      variant?: ToastVariant;
    }) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const item: ToastItem = {
        id,
        title,
        description,
        variant,
        createdAt: Date.now(),
      };
      setToasts((prev) => [...prev.slice(-3), item]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5000);
    },
    [],
  );

  const announceRoute = useCallback((message: string) => {
    setRouteAnnouncement((prev) => (prev === message ? prev : message));
  }, []);

  const value = useMemo<AppStateContextValue>(
    () => ({
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebar,
      mobileNavOpen,
      setMobileNavOpen,
      activeProjectId,
      setActiveProjectId,
      activeAssessmentId,
      setActiveAssessmentId,
      setWorkspaceContext,
      contextRevision,
      bumpContextRevision,
      backendHealth,
      refreshBackendHealth,
      preferences,
      updatePreferences,
      toasts,
      pushToast,
      dismissToast,
      routeAnnouncement,
      announceRoute,
    }),
    [
      sidebarCollapsed,
      toggleSidebar,
      mobileNavOpen,
      activeProjectId,
      setActiveProjectId,
      activeAssessmentId,
      setActiveAssessmentId,
      setWorkspaceContext,
      contextRevision,
      bumpContextRevision,
      backendHealth,
      refreshBackendHealth,
      preferences,
      updatePreferences,
      toasts,
      pushToast,
      dismissToast,
      routeAnnouncement,
      announceRoute,
    ],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used within AppStateProvider');
  }
  return ctx;
}
