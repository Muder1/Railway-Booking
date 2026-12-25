import { useState } from 'react';
import { LogOut, ShieldCheck, Ticket, TrainFront, User } from 'lucide-react';
import { useAuth } from './context/AuthContext';
import SearchTrains from './components/SearchTrains';
import BookingModal from './components/BookingModal';
import MyBookings from './components/MyBookings';
import AdminPanel from './components/AdminPanel';

export default function App() {
  const { user, loading, login, register, logout } = useAuth();
  const [tab, setTab] = useState('search');
  const [selection, setSelection] = useState(null);
  const [resumingHold, setResumingHold] = useState(null);
  const [bookingsVersion, setBookingsVersion] = useState(0);
  const [authMode, setAuthMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: 'passenger1@rail.dev', password: 'password123' });
  const [authError, setAuthError] = useState('');

  async function handleAuth(e) {
    e.preventDefault();
    setAuthError('');
    try {
      if (authMode === 'login') {
        await login(form.email, form.password);
      } else {
        await register(form.name, form.email, form.password);
      }
    } catch (err) {
      setAuthError(err.message);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm font-medium text-slate-500">
        Loading RailReserve...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <button
            onClick={() => setTab('search')}
            className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-indigo-700"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <TrainFront className="h-4 w-4" />
            </span>
            RailReserve
          </button>

          {user && (
            <nav className="flex items-center gap-1.5">
              <button
                onClick={() => setTab('search')}
                className={`rounded-xl px-3.5 py-1.5 text-sm font-semibold transition ${
                  tab === 'search' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Search
              </button>
              <button
                onClick={() => setTab('bookings')}
                className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-sm font-semibold transition ${
                  tab === 'bookings' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Ticket className="h-4 w-4" /> My Bookings
              </button>
              {user.role === 'ADMIN' && (
                <button
                  onClick={() => setTab('admin')}
                  className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-sm font-semibold transition ${
                    tab === 'admin' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <ShieldCheck className="h-4 w-4" /> Admin
                </button>
              )}
              <div className="ml-2 flex items-center gap-2 border-l border-slate-200 pl-3 text-xs font-medium text-slate-600">
                <User className="h-4 w-4 text-slate-400" />
                <span className="hidden sm:inline">{user.name}</span>
                <button
                  onClick={() => {
                    logout();
                    setTab('search');
                  }}
                  title="Sign out"
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            </nav>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        {!user ? (
          <div className="mx-auto mt-8 max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-lg">
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
              {authMode === 'login' ? 'Sign in to RailReserve' : 'Create an account'}
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              One-click seeded demo logins (password: <code>password123</code>)
            </p>

            <div className="mt-4 grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => login('passenger1@rail.dev', 'password123')}
                className="rounded-xl border border-slate-200 bg-slate-50 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                Passenger 1
              </button>
              <button
                type="button"
                onClick={() => login('passenger2@rail.dev', 'password123')}
                className="rounded-xl border border-slate-200 bg-slate-50 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                Passenger 2
              </button>
              <button
                type="button"
                onClick={() => login('admin@rail.dev', 'password123')}
                className="rounded-xl border border-indigo-200 bg-indigo-50 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100"
              >
                Admin
              </button>
            </div>

            {authError && (
              <div className="mt-4 rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{authError}</div>
            )}

            <form onSubmit={handleAuth} className="mt-5 space-y-3">
              {authMode === 'register' && (
                <input
                  required
                  placeholder="Full Name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
                />
              )}
              <input
                required
                type="email"
                placeholder="Email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
              />
              <input
                required
                type="password"
                placeholder="Password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                className="w-full rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700"
              >
                {authMode === 'login' ? 'Sign In' : 'Create Account'}
              </button>
            </form>

            <button
              onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
              className="mt-4 w-full text-center text-xs font-semibold text-indigo-600 hover:underline"
            >
              {authMode === 'login' ? 'Need an account? Register' : 'Already have an account? Sign in'}
            </button>
          </div>
        ) : (
          <>
            {tab === 'search' && <SearchTrains onSelectClass={(train, cls) => setSelection({ train, cls })} />}
            {tab === 'bookings' && (
              <MyBookings key={bookingsVersion} onResumeHold={(booking) => setResumingHold(booking)} />
            )}
            {tab === 'admin' && user.role === 'ADMIN' && <AdminPanel />}
          </>
        )}
      </main>

      {(selection || resumingHold) && (
        <BookingModal
          selection={selection}
          existingHold={resumingHold}
          onClose={() => {
            setSelection(null);
            setResumingHold(null);
          }}
          onComplete={() => setBookingsVersion((v) => v + 1)}
        />
      )}
    </div>
  );
}