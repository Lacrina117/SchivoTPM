import React, { useCallback, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { GembaProvider } from './context/GembaContext';
import { Layout } from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SplashScreen } from './components/SplashScreen';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Scan } from './pages/Scan';
import { AuditExecution } from './pages/AuditExecution';
import { Tickets } from './pages/Tickets';
import { Admin } from './pages/Admin';
import { Supervision } from './pages/Supervision';
import { PlantIncidents } from './pages/PlantIncidents';
import { LiveBoard } from './pages/LiveBoard';
import { MachineHistory } from './pages/MachineHistory';
import { SqdcpBoard } from './pages/SqdcpBoard';

const ProtectedLayout: React.FC = () => {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <Layout />;
};

const SupervisorGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isSupervisor } = useAuth();
  if (!isSupervisor) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
};

const PlantIncidentReporterGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { canReportPlantIncidents } = useAuth();
  if (!canReportPlantIncidents) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
};

const ScanGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isSuperAdmin } = useAuth();
  if (isSuperAdmin) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
};

const LiveBoardGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isSupervisor } = useAuth();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  if (!isSupervisor) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
};

const MachineHistoryGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { canViewMachineHistory } = useAuth();
  if (!canViewMachineHistory) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
};

export const App: React.FC = () => {
  const [showSplash, setShowSplash] = useState(() => {
    if (typeof window === 'undefined') return false;
    if (window.location.pathname.startsWith('/tablero-en-vivo')) return false;
    try {
      if (sessionStorage.getItem('schivo_splash_shown_v1') === 'true') return false;
    } catch {
      // Ignore storage access errors
    }
    return true;
  });
  const handleSplashFinish = useCallback(() => {
    try {
      sessionStorage.setItem('schivo_splash_shown_v1', 'true');
    } catch {
      // Ignore storage access errors
    }
    setShowSplash(false);
  }, []);

  return (
    <ErrorBoundary>
      {showSplash && <SplashScreen onFinish={handleSplashFinish} />}
      <ThemeProvider>
        <AuthProvider>
          <GembaProvider>
            <BrowserRouter>
              <Routes>
                <Route path="/login" element={<Login />} />
                <Route
                  path="/tablero-en-vivo"
                  element={
                    <LiveBoardGuard>
                      <LiveBoard />
                    </LiveBoardGuard>
                  }
                />
                <Route element={<ProtectedLayout />}>
                  <Route path="/" element={<Dashboard />} />
                  <Route
                    path="/scan"
                    element={
                      <ScanGuard>
                        <Scan />
                      </ScanGuard>
                    }
                  />
                  <Route path="/audit/:assetId" element={<AuditExecution />} />
                  <Route path="/audit/:assetId/:templateId" element={<AuditExecution />} />
                  <Route
                    path="/maquina/:assetId/historial"
                    element={
                      <MachineHistoryGuard>
                        <MachineHistory />
                      </MachineHistoryGuard>
                    }
                  />
                  <Route path="/tickets" element={<Tickets />} />
                  <Route path="/findings" element={<Navigate to="/tickets" replace />} />
                  <Route path="/sqdcp" element={<SqdcpBoard />} />
                  <Route
                    path="/admin"
                    element={
                      <SupervisorGuard>
                        <Admin />
                      </SupervisorGuard>
                    }
                  />
                  <Route
                    path="/supervision"
                    element={
                      <SupervisorGuard>
                        <Supervision />
                      </SupervisorGuard>
                    }
                  />
                  <Route
                    path="/incidencias-planta"
                    element={
                      <PlantIncidentReporterGuard>
                        <PlantIncidents />
                      </PlantIncidentReporterGuard>
                    }
                  />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
            </BrowserRouter>
          </GembaProvider>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
};

export default App;
