import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { io } from 'socket.io-client';
import {
  Bell, Flag, Gauge, LogIn, LogOut, Map, MapPin, Menu, Moon, Sun, Trophy, User, Vote, X
} from 'lucide-react';
import { SOCKET_URL, api, getToken } from './api';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CivicAssistant } from './components/CivicAssistant';
import { DemoPanel } from './components/DemoPanel';
import { Avatar, Loading, Toast, cls, formatDate } from './components/ui';
import { Landing } from './pages/Landing';
import { Explore } from './pages/Explore';
import { ReportPage } from './pages/ReportPage';
import { IssuePage } from './pages/IssuePage';
import { Leaderboard } from './pages/Leaderboard';
import { Priorities } from './pages/Priorities';
import { Dashboard } from './pages/Dashboard';
import { AuthPage, MyReports, NotFound, NotificationsPage, Profile } from './pages/AccountPages';

function NavLink({ to, icon: Icon, children, onClick }) {
  const { pathname } = useLocation();
  const active = pathname === to || (to !== '/' && pathname.startsWith(`${to}/`));
  return (
    <Link to={to} onClick={onClick} className={cls('nav-item', active && 'active')}>
      <Icon size={16} />{children}
    </Link>
  );
}

function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="mx-auto max-w-5xl px-5 py-10"><Loading /></div>;
  return user ? children : <Navigate to="/login" replace />;
}

function RequireRole({ role, children }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="mx-auto max-w-5xl px-5 py-10"><Loading /></div>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== role) return <Navigate to="/dashboard" replace />;
  return children;
}

function AppShell() {
  const { user, signOut, notify } = useAuth();
  const location = useLocation();
  const [dark, setDark] = useState(localStorage.getItem('civicgaps-theme') === 'dark');
  const [menu, setMenu] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unread, setUnread] = useState(0);
  const [bellOpen, setBellOpen] = useState(false);
  const [socketOnline, setSocketOnline] = useState(false);
  const bellRef = useRef(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('civicgaps-theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    setMenu(false);
    setBellOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!bellOpen && !menu) return;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setBellOpen(false);
        setMenu(false);
      }
    };
    const onMouseDown = (event) => {
      if (bellOpen && bellRef.current && !bellRef.current.contains(event.target)) {
        setBellOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [bellOpen, menu]);

  const loadNotifications = useCallback(async () => {
    if (!user) {
      setNotifications([]);
      setUnread(0);
      return;
    }
    try {
      const response = await api('/notifications');
      setNotifications(response.notifications);
      setUnread(response.unread);
    } catch (e) {
      notify(e.message, 'error');
    }
  }, [user, notify]);

  useEffect(() => {
    loadNotifications();
    const token = getToken();
    if (!user || !token) {
      setSocketOnline(false);
      return;
    }
    const socket = io(SOCKET_URL, { auth: { token }, reconnection: true });
    let showedOffline = false;
    socket.on('connect', () => {
      setSocketOnline(true);
      showedOffline = false;
      loadNotifications();
    });
    socket.on('disconnect', () => setSocketOnline(false));
    socket.on('notification', item => {
      setNotifications(current => [item, ...current].slice(0, 30));
      setUnread(current => current + 1);
      notify(item.message, 'info');
    });
    socket.on('connect_error', error => {
      setSocketOnline(false);
      if (!showedOffline) {
        notify(`Live updates are offline: ${error.message}. Your inbox will reconnect automatically.`, 'error');
        showedOffline = true;
      }
    });
    return () => socket.disconnect();
  }, [user, loadNotifications, notify]);

  const markRead = async (item) => {
    if (item.is_read) return;
    try {
      await api(`/notifications/${item.id}/read`, { method: 'PATCH' });
      setNotifications(list => list.map(n => n.id === item.id ? { ...n, is_read: 1 } : n));
      setUnread(n => Math.max(0, n - 1));
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  const markAll = async () => {
    try {
      await api('/notifications/read-all', { method: 'PATCH' });
      setNotifications(list => list.map(n => ({ ...n, is_read: 1 })));
      setUnread(0);
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  return (
    <div className="min-h-screen bg-mist text-slate-800 transition-colors dark:bg-[#091521] dark:text-slate-100">
      <header className="sticky top-0 z-[1000] border-b border-slate-200/80 bg-white/90 backdrop-blur-xl dark:border-slate-800 dark:bg-[#0b1c2d]/95">
        <div className="mx-auto flex h-[68px] max-w-[1440px] items-center justify-between px-4 sm:px-7">
          <Link to="/" className="flex items-center gap-2.5" onClick={() => setMenu(false)}>
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-teal-600 text-white shadow-lg shadow-teal-900/15">
              <MapPin size={19} />
            </span>
            <span className="text-[17px] font-extrabold tracking-tight text-navy-900 dark:text-white">
              civic<span className="text-teal-600">gaps</span>
            </span>
          </Link>

          <nav aria-label="Main navigation" className={cls('nav-links', menu ? 'nav-open' : '')}>
            <NavLink to="/explore" icon={Map} onClick={() => setMenu(false)}>Explore</NavLink>
            <NavLink to="/leaderboard" icon={Trophy} onClick={() => setMenu(false)}>Accountability</NavLink>
            <NavLink to="/priorities" icon={Vote} onClick={() => setMenu(false)}>Priorities</NavLink>
            {user && <NavLink to="/dashboard" icon={Gauge} onClick={() => setMenu(false)}>Dashboard</NavLink>}
            {user?.role === 'citizen' && <NavLink to="/my-reports" icon={Flag} onClick={() => setMenu(false)}>My reports</NavLink>}
            {user && (
              <div className="lg:hidden">
                <NavLink to="/profile" icon={User} onClick={() => setMenu(false)}>Profile</NavLink>
                <button
                  type="button"
                  onClick={() => {
                    setMenu(false);
                    signOut();
                    notify('You have signed out.', 'info');
                  }}
                  className="nav-item w-full text-left"
                >
                  <LogOut size={16} /> Sign out
                </button>
              </div>
            )}
            {!user && <NavLink to="/login" icon={LogIn} onClick={() => setMenu(false)}>Sign in</NavLink>}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="icon-btn"
              onClick={() => setDark(value => !value)}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>

            {user && (
              <div className="relative" ref={bellRef}>
                <button
                  type="button"
                  aria-expanded={bellOpen}
                  aria-label={`Notifications, ${unread} unread, live ${socketOnline ? 'connected' : 'reconnecting'}`}
                  className="icon-btn relative"
                  onClick={() => setBellOpen(open => !open)}
                >
                  <Bell size={18} />
                  <span className={cls(
                    'absolute bottom-1 right-1 h-2 w-2 rounded-full ring-2 ring-white dark:ring-[#0b1c2d]',
                    socketOnline ? 'bg-emerald-500' : 'bg-amber-500'
                  )} />
                  {unread > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-red-500 px-1 text-[9px] font-bold leading-4 text-white">
                      {unread > 9 ? '9+' : unread}
                    </span>
                  )}
                </button>

                {bellOpen && (
                  <div className="notification-popover">
                    <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-700">
                      <div>
                        <b className="text-sm">Notifications</b>
                        <p className="mt-0.5 text-[10px] text-slate-400">
                          {socketOnline ? 'Live updates connected' : 'Live updates reconnecting'}
                        </p>
                      </div>
                      <button type="button" className="text-xs font-semibold text-teal-700 dark:text-teal-300" onClick={markAll}>
                        Mark all read
                      </button>
                    </div>
                    <div className="max-h-80 overflow-y-auto">
                      {notifications.length ? (
                        notifications.slice(0, 8).map(item => (
                          <Link
                            key={item.id}
                            to={item.issue_id ? `/issues/${item.issue_id}` : '/notifications'}
                            onClick={() => {
                              markRead(item);
                              setBellOpen(false);
                            }}
                            className={cls(
                              'block border-b border-slate-50 px-4 py-3 text-xs leading-5 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800',
                              !item.is_read && 'bg-teal-50/60 dark:bg-teal-900/10'
                            )}
                          >
                            {item.message}
                            <span className="mt-1 block text-[10px] text-slate-400">
                              {formatDate(item.created_at, { month: 'short', day: 'numeric' })}
                            </span>
                          </Link>
                        ))
                      ) : (
                        <p className="p-5 text-center text-xs text-slate-500">You’re all caught up.</p>
                      )}
                    </div>
                    <Link
                      to="/notifications"
                      onClick={() => setBellOpen(false)}
                      className="block p-3 text-center text-xs font-bold text-teal-700 dark:text-teal-300"
                    >
                      See all notifications
                    </Link>
                  </div>
                )}
              </div>
            )}

            {user ? (
              <div className="hidden items-center gap-2 sm:flex">
                <Link
                  to="/profile"
                  className="flex items-center gap-2 rounded-full pr-2 text-sm font-semibold text-slate-700 hover:text-teal-700 dark:text-slate-100 dark:hover:text-teal-300"
                >
                  <Avatar name={user.name} />
                  <span className="max-w-28 truncate">{user.name.split(' ')[0]}</span>
                </Link>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Sign out"
                  onClick={() => {
                    signOut();
                    notify('You have signed out.', 'info');
                  }}
                >
                  <LogOut size={17} />
                </button>
              </div>
            ) : (
              <Link
                to="/login"
                className="hidden rounded-xl bg-navy-900 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-teal-700 sm:inline-flex"
              >
                Sign in
              </Link>
            )}

            <button
              type="button"
              aria-expanded={menu}
              aria-label={menu ? 'Close menu' : 'Open menu'}
              className="icon-btn lg:hidden"
              onClick={() => setMenu(open => !open)}
            >
              {menu ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
      </header>

      <main className="min-h-[calc(100vh-68px)]">
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/explore" element={<Explore />} />
          <Route path="/report" element={<RequireRole role="citizen"><ReportPage /></RequireRole>} />
          <Route path="/issues/:id" element={<IssuePage />} />
          <Route path="/leaderboard" element={<Leaderboard />} />
          <Route path="/priorities" element={<Priorities />} />
          <Route path="/my-reports" element={<RequireRole role="citizen"><MyReports /></RequireRole>} />
          <Route path="/notifications" element={<RequireAuth><NotificationsPage onReadChange={loadNotifications} /></RequireAuth>} />
          <Route path="/profile" element={<RequireAuth><Profile /></RequireAuth>} />
          <Route path="/dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
          <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <AuthPage />} />
          <Route path="/register" element={user ? <Navigate to="/dashboard" replace /> : <AuthPage register />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>

      <footer className="border-t border-slate-200 bg-white px-5 py-7 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#0b1c2d]">
        <p className="font-bold text-slate-700 dark:text-slate-200">CivicGaps · Metro City</p>
        <p className="mt-1">Public issues deserve public answers.</p>
      </footer>

      <CivicAssistant />
      <DemoPanel />
      <Toast />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
