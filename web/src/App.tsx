import { lazy, Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, Route, Routes } from 'react-router-dom';
import { get } from './lib/api';
import { Layout } from './components/Layout';
import { LoadingBlock, ErrorBox } from './components/ui';
import { AuthScreen } from './pages/AuthScreen';
import { LeadsPage } from './pages/LeadsPage';
import { LeadPage } from './pages/LeadPage';
import { HermesPage } from './pages/HermesPage';
import { SettingsPage } from './pages/SettingsPage';

// Heavier pages (charts, map, drag-and-drop) load on demand.
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const PipelinePage = lazy(() => import('./pages/PipelinePage').then((m) => ({ default: m.PipelinePage })));
const CalendarPage = lazy(() => import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage })));
const AtlasPage = lazy(() => import('./pages/AtlasPage').then((m) => ({ default: m.AtlasPage })));
const MapPage = lazy(() => import('./pages/MapPage').then((m) => ({ default: m.MapPage })));

interface AuthState {
  needsSetup: boolean;
  user: { id: number; username: string } | null;
}

export function App() {
  const auth = useQuery({ queryKey: ['auth'], queryFn: () => get<AuthState>('/auth/state'), staleTime: 60_000 });

  if (auth.isLoading) return <LoadingBlock />;
  if (auth.error) return <div className="p-6"><ErrorBox error={auth.error} /></div>;
  if (auth.data?.needsSetup) return <AuthScreen mode="setup" />;
  if (!auth.data?.user) return <AuthScreen mode="login" />;

  return (
    <Layout username={auth.data.user.username}>
      <Suspense fallback={<LoadingBlock />}>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/leads" element={<LeadsPage />} />
          <Route path="/leads/:id" element={<LeadPage />} />
          <Route path="/pipeline" element={<PipelinePage />} />
          <Route path="/map" element={<MapPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/follow-ups" element={<Navigate to="/calendar?view=list" replace />} />
          <Route path="/hermes" element={<HermesPage />} />
          <Route path="/atlas" element={<AtlasPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}
