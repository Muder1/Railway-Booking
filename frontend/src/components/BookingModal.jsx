import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Clock, Copy, Cpu, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useToast } from '../context/ToastContext';

const BERTH_OPTIONS_BY_CLASS = {
  CC: [{ value: 'CHAIR', label: 'Chair Seat (Sitting)' }],
  AC_1A: [
    { value: '', label: 'No Preference' },
    { value: 'LOWER', label: 'Lower' },
    { value: 'UPPER', label: 'Upper' },
  ],
  AC_2A: [
    { value: '', label: 'No Preference' },
    { value: 'LOWER', label: 'Lower' },
    { value: 'UPPER', label: 'Upper' },
    { value: 'SIDE_LOWER', label: 'Side Lower' },
    { value: 'SIDE_UPPER', label: 'Side Upper' },
  ],
  AC_3A: [
    { value: '', label: 'No Preference' },
    { value: 'LOWER', label: 'Lower' },
    { value: 'MIDDLE', label: 'Middle' },
    { value: 'UPPER', label: 'Upper' },
    { value: 'SIDE_LOWER', label: 'Side Lower' },
    { value: 'SIDE_UPPER', label: 'Side Upper' },
  ],
  SL: [
    { value: '', label: 'No Preference' },
    { value: 'LOWER', label: 'Lower' },
    { value: 'MIDDLE', label: 'Middle' },
    { value: 'UPPER', label: 'Upper' },
    { value: 'SIDE_LOWER', label: 'Side Lower' },
    { value: 'SIDE_UPPER', label: 'Side Upper' },
  ],
};

const STRATEGIES = [
  { value: 'pessimistic', label: 'Pessimistic (SKIP LOCKED)' },
  { value: 'optimistic', label: 'Optimistic (OCC)' },
  { value: 'serializable', label: 'Serializable (SSI)' },
];

export default function BookingModal({ selection, existingHold, onClose, onComplete }) {
  const { toast } = useToast();
  const train = selection?.train;
  const cls = selection?.cls;

  const isChairCar = cls?.coachClass === 'CC';
  const berthOptions = BERTH_OPTIONS_BY_CLASS[cls?.coachClass] || BERTH_OPTIONS_BY_CLASS.AC_3A;

  const [passengers, setPassengers] = useState([
    { name: '', age: 24, berthPref: isChairCar ? 'CHAIR' : '' },
  ]);
  const [allowWaitlist, setAllowWaitlist] = useState(true);
  const [strategy, setStrategy] = useState('pessimistic');
  const [holdBooking, setHoldBooking] = useState(existingHold || null);
  const [holdMeta, setHoldMeta] = useState(null);
  const [confirmKey, setConfirmKey] = useState(existingHold ? `confirm-${crypto.randomUUID()}` : '');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const totalHoldSecondsRef = useRef(300);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const step = !holdBooking ? 1 : holdBooking.status === 'HELD' ? 2 : 3;

  useEffect(() => {
    if (!holdBooking?.expiresAt || holdBooking.status !== 'HELD') return;
    const initialRemaining = Math.max(
      1,
      Math.floor((new Date(holdBooking.expiresAt).getTime() - Date.now()) / 1000)
    );
    totalHoldSecondsRef.current = Math.max(initialRemaining, 60);

    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(holdBooking.expiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(diff);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [holdBooking]);

  function updatePassenger(idx, field, value) {
    setPassengers((prev) => prev.map((p, i) => (i === idx ? { ...p, [field]: value } : p)));
  }

  function addPassenger() {
    if (passengers.length >= 6) return;
    setPassengers((prev) => [...prev, { name: '', age: 25, berthPref: isChairCar ? 'CHAIR' : '' }]);
  }

  function removePassenger(idx) {
    if (passengers.length <= 1) return;
    setPassengers((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleHold(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest('/bookings/hold', {
        method: 'POST',
        headers: {
          'Idempotency-Key': `hold-${crypto.randomUUID()}`,
          'X-Concurrency-Strategy': strategy,
        },
        body: {
          trainRunId: train.trainRunId,
          fromOrder: train.from.stopOrder,
          toOrder: train.to.stopOrder,
          coachClass: cls.coachClass,
          allowWaitlist,
          passengers: passengers.map((p) => ({
            name: p.name.trim(),
            age: Number(p.age),
            berthPref: p.berthPref || null,
          })),
        },
      });
      setHoldBooking(res.booking);
      setHoldMeta(res.meta || null);
      setConfirmKey(`confirm-${crypto.randomUUID()}`);
      toast(
        `Seat hold created (${res.booking.pnr}) via ${res.meta?.strategy || strategy} · ${res.meta?.retries ?? 0} retries`,
        'info'
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirm(paymentMode, reuseKey = false) {
    setError('');
    setBusy(true);
    const keyToUse = reuseKey ? confirmKey : `confirm-${crypto.randomUUID()}`;
    if (!reuseKey) setConfirmKey(keyToUse);

    try {
      const res = await apiRequest(`/bookings/${holdBooking.id}/confirm`, {
        method: 'POST',
        headers: { 'Idempotency-Key': keyToUse },
        body: { paymentMode, simulateDelayMs: paymentMode === 'TIMEOUT' ? 2000 : 0 },
      });
      setHoldBooking(res.booking);
      toast(
        reuseKey && step === 3
          ? `Idempotent replay verified — still ${res.booking.payments.length} payment record for ${res.booking.pnr}.`
          : `Booking ${res.booking.status}: ${res.booking.pnr}`,
        'success'
      );
      if (onComplete) onComplete();
    } catch (err) {
      setError(`${err.code || 'ERROR'}: ${err.message}`);
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  function copyPnr(pnr) {
    navigator.clipboard.writeText(pnr);
    setCopied(true);
    toast(`Copied ${pnr} to clipboard`, 'info', 2500);
    setTimeout(() => setCopied(false), 2000);
  }

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');
  const pct = Math.min(100, Math.max(0, (secondsLeft / totalHoldSecondsRef.current) * 100));
  const barColor = secondsLeft <= 30 ? 'bg-rose-500' : secondsLeft <= 90 ? 'bg-amber-500' : 'bg-emerald-500';

  const headerTitle = train
    ? `${train.trainNumber} · ${train.trainName}`
    : `${holdBooking?.trainRun?.trainNumber || ''} · ${holdBooking?.trainRun?.trainName || 'Resume Booking'}`;
  const headerSub = train
    ? `${train.from.code} → ${train.to.code} · ${cls.coachClass.replace('_', ' ')} · ₹${cls.fare}/pax`
    : `${holdBooking?.coachClass?.replace('_', ' ')} · Stops ${holdBooking?.fromOrder}→${holdBooking?.toOrder}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{headerTitle}</h2>
            <p className="text-xs font-medium text-slate-500">{headerSub}</p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 3-Step Stepper */}
        <div className="mt-4 flex items-center justify-between text-xs font-semibold">
          {[
            { num: 1, label: 'Passengers' },
            { num: 2, label: 'Hold & Pay' },
            { num: 3, label: 'E-Ticket' },
          ].map((s, idx) => (
            <div key={s.num} className="flex flex-1 items-center">
              <div className="flex items-center gap-1.5">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold ${
                    step > s.num
                      ? 'bg-emerald-600 text-white'
                      : step === s.num
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-400'
                  }`}
                >
                  {step > s.num ? <Check className="h-3.5 w-3.5" /> : s.num}
                </span>
                <span className={step >= s.num ? 'text-slate-900' : 'text-slate-400'}>{s.label}</span>
              </div>
              {idx < 2 && (
                <div className={`mx-2 h-0.5 flex-1 ${step > s.num ? 'bg-emerald-500' : 'bg-slate-200'}`} />
              )}
            </div>
          ))}
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        {/* STEP 1: Passenger Details */}
        {step === 1 && (
          <form onSubmit={handleHold} className="mt-5 space-y-4">
            <div className="space-y-2.5">
              {passengers.map((p, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                  <input
                    required
                    minLength={2}
                    placeholder={`Passenger ${idx + 1} Name`}
                    value={p.name}
                    onChange={(e) => updatePassenger(idx, 'name', e.target.value)}
                    className="col-span-5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                  <input
                    required
                    type="number"
                    min={1}
                    max={120}
                    value={p.age}
                    onChange={(e) => updatePassenger(idx, 'age', e.target.value)}
                    className="col-span-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                  {isChairCar ? (
                    <div className="col-span-4 flex items-center rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-600">
                      Chair Seat (Sitting)
                    </div>
                  ) : (
                    <select
                      value={p.berthPref}
                      onChange={(e) => updatePassenger(idx, 'berthPref', e.target.value)}
                      className="col-span-4 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
                    >
                      {berthOptions.map((b) => (
                        <option key={b.value} value={b.value}>
                          {b.label}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => removePassenger(idx)}
                    disabled={passengers.length <= 1}
                    className="col-span-1 flex items-center justify-center text-slate-400 hover:text-rose-600 disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={addPassenger}
                disabled={passengers.length >= 6}
                className="flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" /> Add Passenger (max 6)
              </button>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                <input
                  type="checkbox"
                  checked={allowWaitlist}
                  onChange={(e) => setAllowWaitlist(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Allow Waitlist if full
              </label>
            </div>

            {/* Concurrency Strategy Selector */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                <Cpu className="h-3.5 w-3.5 text-indigo-500" /> Concurrency Strategy (Benchmark Mode)
              </div>
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                {STRATEGIES.map((st) => (
                  <button
                    key={st.value}
                    type="button"
                    onClick={() => setStrategy(st.value)}
                    className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                      strategy === st.value
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'bg-white text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 pt-4">
              <div className="text-sm text-slate-600">
                Total Fare:{' '}
                <span className="text-xl font-extrabold text-slate-900">₹{cls.fare * passengers.length}</span>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
              >
                {busy ? 'Acquiring Lock...' : 'Hold Seats →'}
              </button>
            </div>
          </form>
        )}

        {/* STEP 2: Active Hold & Payment */}
        {step === 2 && (
          <div className="mt-5 space-y-4">
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
              <div className="flex items-center justify-between p-4">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Temporary Hold</div>
                  <div className="font-mono text-lg font-extrabold text-slate-900">{holdBooking.pnr}</div>
                  <div className="mt-0.5 text-xs text-slate-600">
                    {holdBooking.isWaitlistHold ? 'Waitlist Hold (no physical seat yet)' : 'Physical seats locked'}
                    {holdMeta && ` · ${holdMeta.strategy} (${holdMeta.retries} retries)`}
                  </div>
                </div>
                <div
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-mono text-sm font-bold ${
                    secondsLeft <= 30 ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  <Clock className="h-4 w-4" /> {mins}:{secs}
                </div>
              </div>
              <div className="h-1.5 w-full bg-slate-200">
                <div className={`h-full transition-all duration-1000 ${barColor}`} style={{ width: `${pct}%` }} />
              </div>
            </div>

            <div className="space-y-1.5">
              {holdBooking.passengers.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-slate-100 bg-white px-3 py-2 text-sm"
                >
                  <span className="font-medium text-slate-800">
                    {p.name} <span className="text-xs text-slate-400">({p.age} yrs)</span>
                  </span>
                  <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-xs font-bold text-indigo-700">
                    {p.seat ? `${p.seat.coachCode}-${p.seat.seatNumber} · ${p.seat.berthType}` : 'WAITLIST'}
                  </span>
                </div>
              ))}
            </div>

            <div className="space-y-2 border-t border-slate-100 pt-4">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Simulated Payment Gateway · ₹{holdBooking.totalFare}
              </p>
              <div className="grid grid-cols-3 gap-2">
                <button
                  disabled={busy}
                  onClick={() => handleConfirm('SUCCESS', true)}
                  className="rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  Pay (SUCCESS)
                </button>
                <button
                  disabled={busy}
                  onClick={() => handleConfirm('FAIL', false)}
                  className="rounded-xl bg-rose-600 px-3 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-rose-700 disabled:opacity-50"
                >
                  Simulate FAIL
                </button>
                <button
                  disabled={busy}
                  onClick={() => handleConfirm('TIMEOUT', false)}
                  className="rounded-xl bg-amber-600 px-3 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-amber-700 disabled:opacity-50"
                >
                  Simulate TIMEOUT
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: Boarding-Pass Style E-Ticket */}
        {step === 3 && (
          <div className="mt-5 space-y-4">
            <div className="overflow-hidden rounded-2xl border border-slate-200 shadow-sm">
              <div
                className={`flex items-center justify-between px-5 py-4 text-white ${
                  holdBooking.status === 'CONFIRMED'
                    ? 'bg-gradient-to-r from-emerald-600 to-teal-600'
                    : 'bg-gradient-to-r from-amber-500 to-orange-500'
                }`}
              >
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5" />
                  <div>
                    <div className="text-xs font-semibold uppercase opacity-90">
                      {holdBooking.status === 'CONFIRMED' ? 'Confirmed E-Ticket' : `Waitlisted #${holdBooking.wlPosition}`}
                    </div>
                    <div className="font-mono text-lg font-extrabold tracking-wide">{holdBooking.pnr}</div>
                  </div>
                </div>
                <button
                  onClick={() => copyPnr(holdBooking.pnr)}
                  className="flex items-center gap-1 rounded-lg bg-white/20 px-2.5 py-1.5 text-xs font-semibold backdrop-blur hover:bg-white/30"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy PNR'}
                </button>
              </div>

              <div className="flex justify-between border-b border-dashed border-slate-300 bg-slate-50 px-5 py-3 text-xs text-slate-600">
                <span>
                  Class: <strong>{holdBooking.coachClass.replace('_', ' ')}</strong> · Stops{' '}
                  <strong>
                    {holdBooking.fromOrder}→{holdBooking.toOrder}
                  </strong>
                </span>
                <span>
                  Paid: <strong>₹{holdBooking.totalFare}</strong> ({holdBooking.payments?.length || 1} txn)
                </span>
              </div>

              <div className="divide-y divide-slate-100 bg-white px-5 py-2">
                {holdBooking.passengers.map((p) => (
                  <div key={p.id} className="flex items-center justify-between py-2.5 text-sm">
                    <span className="font-semibold text-slate-800">
                      {p.name} <span className="font-normal text-slate-400">({p.age})</span>
                    </span>
                    <span className="rounded-md bg-slate-100 px-2.5 py-1 font-mono text-xs font-bold text-slate-800">
                      {p.seat ? `${p.seat.coachCode}-${p.seat.seatNumber} (${p.seat.berthType})` : p.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                disabled={busy}
                onClick={() => handleConfirm('SUCCESS', true)}
                className="flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Test Idempotent Replay
              </button>
              <button
                onClick={onClose}
                className="rounded-xl bg-slate-900 px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}