import { useEffect, useRef, useState } from 'react';
import LoginPage from '../login/LoginPage';
import DispatcherPage from '../dispatcher/DispatcherPage';
import MapPage from '../dispatcher/MapPage';
import PlannedRepairPage from '../dispatcher/PlannedRepairPage';
import ReportsPage from '../reports/ReportsPage';
import ContractorsPage from './ContractorsPage';
import AdminPage from './AdminPage';
import UsersPage from './UsersPage';
import ContractorPage from '../contractor/ContractorPage';
import { Sidebar, isSidebarTab, type SidebarTab } from '../../components/Sidebar';
import { api, session, AUTH_EXPIRED_EVENT, AUTH_EXPIRED_STORAGE_KEY, IS_DEMO, KEYS } from '../../api';

import { resetReferenceCache } from '../../data/useReference';
import { MenuIcon } from '../../components/UiIcons';
const ACTIVE_TAB_KEY = 'neo.activeTab';

function restoreActiveTab(): SidebarTab {
  if (!session.accessToken || session.role !== 'dispatcher') return 'dispatcher';
  try {
    const saved = JSON.parse(sessionStorage.getItem(ACTIVE_TAB_KEY) ?? 'null') as
      { sessionId: string | null; tab: unknown } | null;
    if (saved && saved.sessionId === session.id && isSidebarTab(saved.tab)) return saved.tab;
  } catch {
    // Невалидное значение не мешает открыть очередь.
  }
  return 'dispatcher';
}

export default function App() {
  // Сессию восстанавливаем из localStorage, если токен ещё есть
  const [userRole, setUserRole] = useState<'dispatcher' | 'contractor' | null>(() =>
    session.accessToken ? session.role : null
  );
  const [activeTab, setActiveTab] = useState<SidebarTab>(restoreActiveTab);

  const [sessionScope, setSessionScope] = useState(session.id);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const exitDialog = useRef<HTMLDialogElement>(null);
  const [focusRequestId, setFocusRequestId] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false); // меню на узких экранах

  useEffect(() => {
    const syncSession = () => {
      resetReferenceCache();
      exitDialog.current?.close();
      setUserRole(session.accessToken ? session.role : null);
      setSessionScope(session.id);
      sessionStorage.removeItem(ACTIVE_TAB_KEY);
      setActiveTab('dispatcher');
      setMenuOpen(false);
      setFocusRequestId(null);
    };
    const onExpired = () => {
      if (session.accessToken) return;
      setSessionExpired(true);
      syncSession();
    };
    const syncOtherTab = (event: StorageEvent) => {
      if (event.storageArea !== localStorage) return;
      if (event.key === AUTH_EXPIRED_STORAGE_KEY && event.newValue) {
        onExpired();
      } else if (event.key === null || (event.key === KEYS.access && !event.newValue) || event.key === KEYS.sessionId) {
        if (session.accessToken) setSessionExpired(false);
        syncSession();
      }
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    window.addEventListener('storage', syncOtherTab);
    return () => {
      window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
      window.removeEventListener('storage', syncOtherTab);
    };
  }, []);

  useEffect(() => {
    if (!userRole || IS_DEMO) return;
    let pending = false;
    const checkSession = async () => {
      const expiry = session.accessExpiresAt;
      if (pending || document.hidden || !navigator.onLine || expiry === null || expiry > Date.now()) return;
      pending = true;
      try {
        await api.me();
      } catch {
        // При недействительном refresh сработает AUTH_EXPIRED_EVENT.
        // Временный сбой проверим снова, не стирая токены.
      } finally {
        pending = false;
      }
    };
    void checkSession();
    const timer = window.setInterval(checkSession, 30_000);
    document.addEventListener('visibilitychange', checkSession);
    window.addEventListener('online', checkSession);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkSession);
      window.removeEventListener('online', checkSession);
    };
  }, [userRole, sessionScope]);

  const openTab = (tab: SidebarTab, requestId: number | null = null) => {
    sessionStorage.setItem(ACTIVE_TAB_KEY, JSON.stringify({ sessionId: session.id, tab }));
    setActiveTab(tab);
    setFocusRequestId(requestId);
    setMenuOpen(false);
  };

  const requestLogout = () => exitDialog.current?.showModal();
  const confirmLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await api.logout();
    } finally {
      exitDialog.current?.close();
      resetReferenceCache();
      setUserRole(session.accessToken ? session.role : null);
      setSessionScope(session.id);
      sessionStorage.removeItem(ACTIVE_TAB_KEY);
      setActiveTab('dispatcher');
      setFocusRequestId(null);
      setMenuOpen(false);
      setLoggingOut(false);
    }
  };

  if (!userRole) {
    return (
      <LoginPage
        sessionExpired={sessionExpired}
        onDismissSessionNotice={() => setSessionExpired(false)}
        onLogin={(role) => {
          setSessionExpired(false);
          setSessionScope(session.id);
          setUserRole(role);
        }}
      />
    );
  }

  return (
    <div key={sessionScope ?? undefined} className="relative flex h-screen w-full bg-neutral-100 antialiased overflow-hidden">
      {IS_DEMO && (
        <div className="absolute bottom-3 right-3 z-[2000] px-3 py-1.5 rounded-full bg-neutral-800 text-white text-xs shadow-lg pointer-events-none">
          Демо-режим: изменения хранятся только в браузере
        </div>
      )}
      {userRole === 'contractor' ? (
        <ContractorPage onLogout={requestLogout} />
      ) : (
        <>
          <Sidebar
            activeTab={activeTab}
            onSelectTab={openTab}
            onLogout={requestLogout}
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
          />

          <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
            <div className="lg:hidden flex h-12 shrink-0 items-center gap-3 bg-neutral-600 px-3 text-white">
              <button
                type="button"
                onClick={() => setMenuOpen(true)}
                aria-label="Открыть меню"
                className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <MenuIcon className="h-5 w-5" />
              </button>
              <span className="text-xs font-light leading-tight">NEO-СЕРВИС: ЯМОЧНЫЙ РЕМОНТ</span>
            </div>
            {activeTab === 'dispatcher' && <DispatcherPage focusRequestId={focusRequestId} />}
            {activeTab === 'map' && (
              <MapPage onNavigateToRequest={(id) => openTab('dispatcher', id)} />
            )}
            {activeTab === 'planned' && <PlannedRepairPage />}
            {activeTab === 'reports' && <ReportsPage />}
            {activeTab === 'contractors' && <ContractorsPage />}
            {activeTab === 'admin' && <AdminPage />}
            {activeTab === 'users' && <UsersPage />}
          </div>
        </>
      )}
      <dialog
        ref={exitDialog}
        aria-labelledby="logout-title"
        aria-describedby="logout-description"
        onCancel={(event) => { if (loggingOut) event.preventDefault(); }}
        className="w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-white p-6 text-neutral-800 shadow-xl backdrop:bg-black/40"
      >
        <h2 id="logout-title" className="block-title">Выйти из аккаунта?</h2>
        <p id="logout-description" className="mt-2 text-sm text-neutral-600">Для возвращения в систему потребуется снова войти.</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" className="neo-button neo-button-secondary" autoFocus disabled={loggingOut}
            onClick={() => exitDialog.current?.close()}>
            Остаться
          </button>
          <button type="button" className="neo-button neo-button-primary" disabled={loggingOut} onClick={() => void confirmLogout()}>
            {loggingOut ? 'Выходим…' : 'Выйти'}
          </button>
        </div>
      </dialog>
    </div>
  );
}