import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Route,
  Search,
  Sparkles,
  TrainFront,
} from 'lucide-react';
import { apiRequest } from '../api/client';

function addDays(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}

function formatShortDate(iso) {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function formatDuration(mins) {
  if (mins == null) return '—';
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

const POPULAR_ROUTES = [
  { from: 'ADI', to: 'MMCT', label: 'ADI → MMCT' },
  { from: 'MMCT', to: 'NDLS', label: 'MMCT → NDLS' },
  { from: 'ADI', to: 'NDLS', label: 'ADI → NDLS' },
];

export default function SearchTrains({ onSelectClass }) {
  const [stations, setStations] = useState([]);
  const [from, setFrom] = useState('ADI');
  const [to, setTo] = useState('MMCT');
  const [date, setDate] = useState(addDays(1));
  const [results, setResults] = useState([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [openScheduleId, setOpenScheduleId] = useState(null);
  const [schedules, setSchedules] = useState({});
  const [loadingScheduleId, setLoadingScheduleId] = useState(null);

  useEffect(() => {
    apiRequest('/stations')
      .then((res) => setStations(res.stations || []))
      .catch((err) => setError(err.message));
  }, []);

  async function runSearch(f = from, t = to, d = date) {
    setError('');
    setLoading(true);
    setOpenScheduleId(null);
    try {
      const res = await apiRequest(`/trains/search?from=${f}&to=${t}&date=${d}`);
      setResults(res.results || []);
      setSearched(true);
    } catch (err) {
      setError(err.message);
      setResults([]);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    runSearch();
  }

  function swapStations() {
    setFrom(to);
    setTo(from);
  }

  async function toggleSchedule(train) {
    if (openScheduleId === train.trainRunId) {
      setOpenScheduleId(null);
      return;
    }
    setOpenScheduleId(train.trainRunId);
    if (schedules[train.trainNumber]) return;

    setLoadingScheduleId(train.trainRunId);
    try {
      const res = await apiRequest(`/trains/${train.trainNumber}/schedule`);
      setSchedules((prev) => ({ ...prev, [train.trainNumber]: res.stops || [] }));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingScheduleId(null);
    }
  }

  const quickDates = [
    { label: 'Tomorrow', value: addDays(1) },
    { label: formatShortDate(addDays(2)), value: addDays(2) },
    { label: formatShortDate(addDays(3)), value: addDays(3) },
  ];

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-indigo-900 p-6 text-white shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Book Train Tickets</h1>
            <p className="mt-1 text-sm text-indigo-200">
              Segment-aware inventory with atomic seat holds & automatic waitlist promotion.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 flex items-center gap-1 text-xs text-indigo-300">
              <Sparkles className="h-3.5 w-3.5" /> Quick Routes:
            </span>
            {POPULAR_ROUTES.map((r) => (
              <button
                key={r.label}
                type="button"
                onClick={() => {
                  setFrom(r.from);
                  setTo(r.to);
                  runSearch(r.from, r.to, date);
                }}
                className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white backdrop-blur transition hover:bg-white/20"
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {/* Floating Search Form */}
        <form
          onSubmit={handleSubmit}
          className="mt-5 grid grid-cols-1 gap-3 rounded-xl bg-white p-4 text-slate-900 shadow-lg md:grid-cols-12"
        >
          <div className="md:col-span-4">
            <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-400">From</label>
            <select
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium focus:border-indigo-500 focus:bg-white focus:outline-none"
            >
              {stations.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end justify-center md:col-span-1">
            <button
              type="button"
              onClick={swapStations}
              title="Swap stations"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-600"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>
          </div>

          <div className="md:col-span-4">
            <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-400">To</label>
            <select
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium focus:border-indigo-500 focus:bg-white focus:outline-none"
            >
              {stations.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Journey Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 md:col-span-12">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-400">Quick dates:</span>
              {quickDates.map((qd) => (
                <button
                  key={qd.value}
                  type="button"
                  onClick={() => setDate(qd.value)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                    date === qd.value
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {qd.label}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
            >
              <Search className="h-4 w-4" />
              {loading ? 'Searching...' : 'Search Trains'}
            </button>
          </div>
        </form>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* Skeleton Loader */}
      {loading && (
        <div className="space-y-4">
          {[1, 2].map((n) => (
            <div key={n} className="animate-pulse rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex justify-between">
                <div className="h-5 w-48 rounded bg-slate-200" />
                <div className="h-5 w-32 rounded bg-slate-200" />
              </div>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="h-16 rounded-xl bg-slate-100" />
                <div className="h-16 rounded-xl bg-slate-100" />
                <div className="h-16 rounded-xl bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && searched && results.length === 0 && !error && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <TrainFront className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-2 text-sm font-semibold text-slate-700">
            No trains found between {from} and {to} on {date}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Try one of the quick routes above or pick Tomorrow / +2 Days.
          </p>
        </div>
      )}

      {/* Train Results */}
      {!loading && (
        <div className="space-y-4">
          {results.map((train) => (
            <div
              key={train.trainRunId}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-200 hover:shadow-md"
            >
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                    <TrainFront className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-700">
                        #{train.trainNumber}
                      </span>
                      <h3 className="text-base font-bold text-slate-900">{train.trainName}</h3>
                    </div>
                    <p className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                      <Calendar className="h-3.5 w-3.5" /> {train.runDepartureDate} · {train.distanceKm} km · Stops{' '}
                      {train.from.stopOrder}→{train.to.stopOrder}
                    </p>
                  </div>
                </div>

                {/* Visual Route Timeline */}
                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <div className="text-base font-extrabold text-slate-900">
                      {train.from.departureTime || '--:--'}
                    </div>
                    <div className="text-xs font-semibold text-slate-500">{train.from.code}</div>
                  </div>
                  <div className="flex flex-col items-center">
                    <span className="flex items-center gap-1 text-[11px] font-medium text-slate-400">
                      <Clock className="h-3 w-3" /> {formatDuration(train.durationMin)}
                    </span>
                    <div className="mt-1 flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-indigo-500" />
                      <span className="h-0.5 w-16 bg-slate-200" />
                      <ArrowRight className="h-3.5 w-3.5 text-indigo-500" />
                    </div>
                  </div>
                  <div>
                    <div className="text-base font-extrabold text-slate-900">{train.to.arrivalTime || '--:--'}</div>
                    <div className="text-xs font-semibold text-slate-500">{train.to.code}</div>
                  </div>
                </div>
              </div>

              {/* Class Cards */}
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {train.classes.map((cls) => {
                  const isAvail = cls.availableSeats > 0;
                  return (
                    <button
                      key={cls.coachClass}
                      onClick={() => onSelectClass(train, cls)}
                      className={`group flex items-center justify-between rounded-xl border p-3.5 text-left transition ${
                        isAvail
                          ? 'border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/40'
                          : 'border-amber-200/80 bg-amber-50/20 hover:border-amber-400 hover:bg-amber-50/50'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-bold text-slate-900">{cls.coachClass.replace('_', ' ')}</div>
                        <span
                          className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            isAvail ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {cls.statusLabel}
                        </span>
                      </div>
                      <div className="text-right">
                        <div className="text-lg font-extrabold text-slate-900">₹{cls.fare}</div>
                        <div className="text-[11px] font-semibold text-indigo-600 transition group-hover:translate-x-0.5">
                          Select →
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Expandable Full Schedule */}
              <div className="mt-4 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => toggleSchedule(train)}
                  className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  <Route className="h-3.5 w-3.5" />
                  {openScheduleId === train.trainRunId ? 'Hide Schedule' : 'View Full Schedule'}
                  {openScheduleId === train.trainRunId ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>

                {openScheduleId === train.trainRunId && (
                  <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 bg-slate-50/70">
                    {loadingScheduleId === train.trainRunId ? (
                      <div className="p-4 text-xs text-slate-500">Loading schedule...</div>
                    ) : (
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-100 text-[11px] font-bold uppercase text-slate-500">
                          <tr>
                            <th className="px-3 py-2">#</th>
                            <th className="px-3 py-2">Station</th>
                            <th className="px-3 py-2">Arrival</th>
                            <th className="px-3 py-2">Departure</th>
                            <th className="px-3 py-2">Day</th>
                            <th className="px-3 py-2 text-right">Distance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70">
                          {(schedules[train.trainNumber] || []).map((stop) => {
                            const inSegment =
                              stop.stopOrder >= train.from.stopOrder && stop.stopOrder <= train.to.stopOrder;
                            const isEndpoint =
                              stop.stopOrder === train.from.stopOrder || stop.stopOrder === train.to.stopOrder;
                            return (
                              <tr key={stop.stopOrder} className={inSegment ? 'bg-indigo-50/70' : 'opacity-65'}>
                                <td className="px-3 py-2 font-mono text-slate-500">{stop.stopOrder}</td>
                                <td className="px-3 py-2 font-semibold text-slate-800">
                                  <span className="font-mono text-indigo-700">{stop.code}</span> — {stop.name}
                                  {isEndpoint && (
                                    <span className="ml-2 rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                      {stop.stopOrder === train.from.stopOrder ? 'Boarding' : 'Deboarding'}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 font-mono">{stop.arrivalTime || 'Starts'}</td>
                                <td className="px-3 py-2 font-mono">{stop.departureTime || 'Ends'}</td>
                                <td className="px-3 py-2">Day {stop.day}</td>
                                <td className="px-3 py-2 text-right font-mono">{stop.distanceKm} km</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}