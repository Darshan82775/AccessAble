import { Suspense, lazy } from 'react';
import { MotionConfig } from 'framer-motion';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { Skeleton } from '@/components/ui/Skeleton';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { LandingPage } from '@/pages/LandingPage';
import { AppStateProvider } from '@/state/AppStateContext';
import { AuthProvider } from '@/state/AuthContext';

const ResearchMethodologyPage = lazy(() =>
  import('@/pages/ResearchMethodologyPage').then((m) => ({ default: m.ResearchMethodologyPage })),
);
const SignInPage = lazy(() =>
  import('@/pages/SignInPage').then((m) => ({ default: m.SignInPage })),
);
const SignUpPage = lazy(() =>
  import('@/pages/SignUpPage').then((m) => ({ default: m.SignUpPage })),
);

const OverviewPage = lazy(() =>
  import('@/pages/app/OverviewPage').then((m) => ({ default: m.OverviewPage })),
);
const NewAssessmentPage = lazy(() =>
  import('@/pages/app/NewAssessmentPage').then((m) => ({ default: m.NewAssessmentPage })),
);
const ProjectsPage = lazy(() =>
  import('@/pages/app/ProjectsPage').then((m) => ({ default: m.ProjectsPage })),
);
const IssueExplorerPage = lazy(() =>
  import('@/pages/app/IssueExplorerPage').then((m) => ({ default: m.IssueExplorerPage })),
);
const AIInsightsPage = lazy(() =>
  import('@/pages/app/AIInsightsPage').then((m) => ({ default: m.AIInsightsPage })),
);
const ScreenReaderLabPage = lazy(() =>
  import('@/pages/app/ScreenReaderLabPage').then((m) => ({ default: m.ScreenReaderLabPage })),
);
const RepairWorkspacePage = lazy(() =>
  import('@/pages/app/RepairWorkspacePage').then((m) => ({ default: m.RepairWorkspacePage })),
);
const VerificationCentrePage = lazy(() =>
  import('@/pages/app/VerificationCentrePage').then((m) => ({ default: m.VerificationCentrePage })),
);
const ReportsHistoryPage = lazy(() =>
  import('@/pages/app/ReportsHistoryPage').then((m) => ({ default: m.ReportsHistoryPage })),
);
const GitHubConnectionsPage = lazy(() =>
  import('@/pages/app/GitHubConnectionsPage').then((m) => ({ default: m.GitHubConnectionsPage })),
);
const SettingsPage = lazy(() =>
  import('@/pages/app/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const NotFoundPage = lazy(() =>
  import('@/pages/app/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);

function RouteLoadingFallback() {
  return (
    <div aria-busy="true" aria-label="Loading workspace view" className="space-y-4 py-4">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-28 w-full" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    </div>
  );
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <AuthProvider>
          <AppStateProvider>
            <BrowserRouter>
              <Suspense fallback={<RouteLoadingFallback />}>
                <Routes>
                  <Route path="/" element={<LandingPage />} />
                  <Route path="/research" element={<ResearchMethodologyPage />} />
                  <Route path="/signin" element={<SignInPage />} />
                  <Route path="/signup" element={<SignUpPage />} />

                  <Route path="/app" element={<AppShell />}>
                    <Route index element={<Navigate to="/app/overview" replace />} />
                    <Route path="overview" element={<OverviewPage />} />
                    <Route path="assessments/new" element={<NewAssessmentPage />} />
                    <Route path="projects" element={<ProjectsPage />} />
                    <Route path="issues" element={<IssueExplorerPage />} />
                    <Route path="ai-insights" element={<AIInsightsPage />} />
                    <Route path="screen-reader-lab" element={<ScreenReaderLabPage />} />
                    <Route path="repairs" element={<RepairWorkspacePage />} />
                    <Route path="verification" element={<VerificationCentrePage />} />
                    <Route path="reports" element={<ReportsHistoryPage />} />
                    <Route path="github" element={<GitHubConnectionsPage />} />
                    <Route path="settings" element={<SettingsPage />} />
                  </Route>

                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </Suspense>
            </BrowserRouter>
          </AppStateProvider>
        </AuthProvider>
      </TooltipProvider>
    </MotionConfig>
  );
}

export default App;
