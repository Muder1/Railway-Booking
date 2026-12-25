import { useEffect, useState } from 'react';
import { CalendarPlus, RefreshCw } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useToast } from '../context/ToastContext';

const BADGE = {
  CONFIRMED: 'bg-emerald-100 text-emerald-800',
  WAITLISTED: 'bg-amber-100 text-amber-800',
  HELD: 'bg-sky-100 text-sky-800',
  CANCELLED: 'bg-slate-100 text-slate-600',
  EXPIRED: 'bg-rose-100 text-rose-700',
  FAILED: 'bg-rose-100 text-rose-700',
};

export default function AdminPanel() {
  const { toast } = useToast();
  const [trains, setTrains] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [trainId, setTrainId] = useState('');
  const [departureDate, setDepartureDate] = useState('');
  const [loading, setLoading] = useState(true);

  async function loadAll() {
    setLoading(true);
    try {
      const [tRes, bRes] = await Promise.all([apiRequest('/admin/trains'), apiRequest('/admin/bookings')]);
      setTrains(tRes.trains || []);
      setBookings(bRes.bookings || []);
      if (!trainId && tRes.trains?.length) setTrainId(String(tRes.trains[0].id));
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleScheduleRun(e) {
    e.preventDefault();
    try {
      const res = await apiRequest('/admin/train-runs', {
        method: 'POST',
        body: { trainId: Number(trainId), departureDate },
      });
      toast(
        `Scheduled TrainRun #${res.trainRun.id} (${res.trainRun._count.trainRunSeats} seats initialized).`,
        'success'
      );
      setDepartureDate('');
      loadAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  const confirmedCount = bookings.filter((b) => b.status === 'CONFIRMED').length;
  const wlCount = bookings.filter((b) => b.status === 'WAITLISTED').length;
  const revenue = bookings
    .filter((b) => b.status === 'CONFIRMED' || b.status === 'WAITLISTED')
    .reduce((sum, b) => sum + b.totalFare, 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900">Admin Fleet & Audit</h2>
          <p className="text-xs text-slate-500">Schedule new train runs and inspect system-wide PNR states.</p>
        </div>
        <button
          onClick={loadAll}
          className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { label: 'Active Trains', value: trains.length, accent: 'text-indigo-700' },
          { label: 'Confirmed PNRs', value: confirmedCount, accent: 'text-emerald-700' },
          { label: 'Waitlisted PNRs', value: wlCount, accent: 'text-amber-700' },
          { label: 'Active Revenue', value: `₹${revenue.toLocaleString('en-IN')}`, accent: 'text-slate-900' },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{kpi.label}</div>
            <div className={`mt-1 text-2xl font-extrabold ${kpi.accent}`}>{kpi.value}</div>
          </div>
        ))}
      </div>

      {/* Schedule Run Form */}
      <form
        onSubmit={handleScheduleRun}
        className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
      >
        <div>
          <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-400">Train</label>
          <select
            value={trainId}
            onChange={(e) => setTrainId(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium"
          >
            {trains.map((t) => (
              <option key={t.id} value={t.id}>
                {t.trainNumber} — {t.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Departure Date
          </label>
          <input
            required
            type="date"
            value={departureDate}
            onChange={(e) => setDepartureDate(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium"
          />
        </div>
        <button
          type="submit"
          className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          <CalendarPlus className="h-4 w-4" /> Schedule Run
        </button>
      </form>

      {/* Fleet Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {trains.map((t) => (
          <div key={t.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="font-bold text-slate-900">
              {t.trainNumber} · {t.name}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {t.routeStops.map((s) => s.station.code).join(' → ')}
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {t.trainCoaches.map((c) => (
                <span key={c.id} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                  {c.coachCode} ({c.coachType.coachClass.replace('_', ' ')})
                </span>
              ))}
            </div>
            <div className="mt-2.5 text-xs text-slate-500">
              Runs: {t.trainRuns.map((r) => r.departureDate.slice(0, 10)).join(', ') || 'None'}
            </div>
          </div>
        ))}
      </div>

      {/* Audit Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">PNR</th>
              <th className="px-4 py-3">User</th>
              <th className="px-4 py-3">Train</th>
              <th className="px-4 py-3">Class / Seg</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Fare</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {bookings.map((b) => (
              <tr key={b.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-3 font-mono font-bold text-slate-900">{b.pnr}</td>
                <td className="px-4 py-3 text-slate-600">{b.user?.email}</td>
                <td className="px-4 py-3 font-medium text-slate-700">{b.trainRun?.train?.trainNumber}</td>
                <td className="px-4 py-3 text-slate-600">
                  {b.coachClass.replace('_', ' ')} ({b.fromOrder}→{b.toOrder})
                </td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${BADGE[b.status] || ''}`}>
                    {b.status}
                  </span>
                </td>
                <td className="px-4 py-3 text-right font-bold text-slate-900">₹{b.totalFare}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}