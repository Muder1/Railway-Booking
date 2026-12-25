import { useEffect, useState } from 'react';
import { Clock, Copy, CreditCard, RefreshCw, Search, XCircle } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useToast } from '../context/ToastContext';

const STATUS_STYLE = {
  CONFIRMED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  WAITLISTED: 'bg-amber-100 text-amber-800 border-amber-200',
  HELD: 'bg-sky-100 text-sky-800 border-sky-200',
  CANCELLED: 'bg-slate-100 text-slate-600 border-slate-200',
  EXPIRED: 'bg-rose-100 text-rose-700 border-rose-200',
  FAILED: 'bg-rose-100 text-rose-700 border-rose-200',
};

const FILTERS = ['ALL', 'CONFIRMED', 'WAITLISTED', 'HELD', 'CANCELLED', 'EXPIRED'];

export default function MyBookings({ onResumeHold }) {
  const { toast } = useToast();
  const [bookings, setBookings] = useState([]);
  const [filter, setFilter] = useState('ALL');
  const [confirmCancelId, setConfirmCancelId] = useState(null);
  const [pnrQuery, setPnrQuery] = useState('');
  const [pnrResult, setPnrResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function loadBookings() {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest('/bookings');
      setBookings(res.bookings || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadBookings();
  }, []);

  async function handleCancel(booking) {
    setError('');
    setConfirmCancelId(null);
    try {
      const res = await apiRequest(`/bookings/${booking.id}/cancel`, {
        method: 'POST',
        headers: { 'Idempotency-Key': `cancel-${crypto.randomUUID()}` },
      });
      if (res.promotedBookings?.length > 0) {
        const list = res.promotedBookings.map((p) => `${p.pnr} (${p.seats.join(', ')})`).join('; ');
        toast(`Cancelled ${booking.pnr}. Waitlist promoted: ${list}`, 'success', 6500);
      } else {
        toast(`Cancelled booking ${booking.pnr}.`, 'info');
      }
      loadBookings();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function handlePnrSearch(e) {
    e.preventDefault();
    if (!pnrQuery.trim()) return;
    setError('');
    try {
      const res = await apiRequest(`/bookings/${pnrQuery.trim().toUpperCase()}`);
      setPnrResult(res.booking);
    } catch (err) {
      setPnrResult(null);
      toast(err.message, 'error');
    }
  }

  function copyPnr(pnr) {
    navigator.clipboard.writeText(pnr);
    toast(`Copied ${pnr}`, 'info', 2000);
  }

  const visibleBookings = filter === 'ALL' ? bookings : bookings.filter((b) => b.status === filter);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form onSubmit={handlePnrSearch} className="flex gap-2">
          <input
            value={pnrQuery}
            onChange={(e) => setPnrQuery(e.target.value)}
            placeholder="Lookup PNR (e.g. PNR...)"
            className="w-56 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm shadow-xs focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            className="flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <Search className="h-4 w-4" /> Lookup
          </button>
        </form>

        <button
          onClick={loadBookings}
          className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-xs hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>

      {/* Status Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => {
          const count = f === 'ALL' ? bookings.length : bookings.filter((b) => b.status === f).length;
          return (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                filter === f
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {f} <span className="ml-0.5 opacity-75">({count})</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
      )}

      {pnrResult && (
        <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/50 p-4 text-sm">
          <div className="flex items-center justify-between">
            <span className="font-mono font-bold text-indigo-900">PNR Lookup: {pnrResult.pnr}</span>
            <button onClick={() => setPnrResult(null)} className="text-xs font-semibold text-slate-500 hover:underline">
              Dismiss
            </button>
          </div>
          <p className="mt-1 text-slate-700">
            Status: <strong>{pnrResult.status}</strong> · {pnrResult.trainRun?.trainNumber}{' '}
            {pnrResult.trainRun?.trainName} · Stops {pnrResult.fromOrder}→{pnrResult.toOrder}
          </p>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div key={n} className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : visibleBookings.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          No bookings match the <strong>{filter}</strong> filter.
        </div>
      ) : (
        <div className="space-y-3">
          {visibleBookings.map((b) => {
            const isActiveHold = b.status === 'HELD' && (!b.expiresAt || new Date(b.expiresAt) > new Date());
            return (
              <div key={b.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      onClick={() => copyPnr(b.pnr)}
                      title="Copy PNR"
                      className="flex items-center gap-1 font-mono text-base font-extrabold text-slate-900 hover:text-indigo-600"
                    >
                      {b.pnr} <Copy className="h-3.5 w-3.5 opacity-40" />
                    </button>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                        STATUS_STYLE[b.status] || 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {b.status}
                      {b.status === 'WAITLISTED' && b.wlPosition ? ` #${b.wlPosition}` : ''}
                    </span>
                    <span className="text-xs font-medium text-slate-500">
                      {b.coachClass.replace('_', ' ')} · Stops {b.fromOrder}→{b.toOrder}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="mr-1 text-base font-extrabold text-slate-900">₹{b.totalFare}</span>

                    {isActiveHold && onResumeHold && (
                      <button
                        onClick={() => onResumeHold(b)}
                        className="flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        <CreditCard className="h-3.5 w-3.5" /> Complete Pay
                      </button>
                    )}

                    {['HELD', 'CONFIRMED', 'WAITLISTED'].includes(b.status) &&
                      (confirmCancelId === b.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handleCancel(b)}
                            className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
                          >
                            Confirm Cancel
                          </button>
                          <button
                            onClick={() => setConfirmCancelId(null)}
                            className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmCancelId(b.id)}
                          className="flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Cancel
                        </button>
                      ))}
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                  <span>
                    {b.trainRun?.trainNumber} · <strong className="text-slate-700">{b.trainRun?.trainName}</strong> (
                    {b.trainRun?.departureDate})
                  </span>
                  {isActiveHold && b.expiresAt && (
                    <span className="flex items-center gap-1 font-semibold text-amber-700">
                      <Clock className="h-3.5 w-3.5" /> Expires at {new Date(b.expiresAt).toLocaleTimeString()}
                    </span>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {b.passengers.map((p) => (
                    <span key={p.id} className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs text-slate-700">
                      {p.name} ({p.age}) —{' '}
                      <strong className="font-mono text-slate-900">
                        {p.seat ? `${p.seat.coachCode}-${p.seat.seatNumber}` : p.status}
                      </strong>
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}