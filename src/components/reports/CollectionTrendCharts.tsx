import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, TrendingUp } from 'lucide-react';
import { formatDateShort, formatINR } from '../../lib/format.ts';
import type {
  DailyCollectionSummaryRecord,
  MonthlyBillRecord,
  PaymentRecord,
} from '../../lib/types.ts';

interface CollectionTrendChartsProps {
  summaries: DailyCollectionSummaryRecord[];
  bills: MonthlyBillRecord[];
  payments: PaymentRecord[];
  selectedMonth: string;
  showAllMonths: boolean;
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', {
    month: 'short',
    year: '2-digit',
  });
}

function formatAxisCompactINR(value: number): string {
  if (value >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `₹${Math.round(value / 1000)}k`;
  return `₹${Math.round(value)}`;
}

interface ChartTooltipEntry {
  name?: string;
  value?: number;
  color?: string;
}

function CurrencyTooltip({
  active,
  label,
  payload,
  extra,
}: {
  active?: boolean;
  label?: string;
  payload?: ChartTooltipEntry[];
  extra?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const total = payload.reduce((s, entry) => s + (Number(entry.value) || 0), 0);

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-lg text-xs space-y-1.5 min-w-[170px]">
      <p className="font-bold text-slate-900 border-b border-slate-100 pb-1">{label}</p>
      {payload.map((entry) => (
        <div key={entry.name} className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-600">
            <span
              className="w-2.5 h-2.5 rounded-sm shrink-0"
              style={{ backgroundColor: entry.color || '#0d6efd' }}
            />
            {entry.name}
          </span>
          <span className="font-mono font-bold text-slate-900 tabular-nums">
            {formatINR(Number(entry.value) || 0)}
          </span>
        </div>
      ))}
      {payload.length > 1 && (
        <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-100 font-semibold text-slate-800">
          <span>Sum</span>
          <span className="font-mono tabular-nums">{formatINR(total)}</span>
        </div>
      )}
      {extra && <p className="text-[11px] text-slate-500 pt-0.5">{extra}</p>}
    </div>
  );
}

export function CollectionTrendCharts({
  summaries,
  bills,
  payments,
  selectedMonth,
  showAllMonths,
}: CollectionTrendChartsProps) {
  const [dailyMode, setDailyMode] = useState<'SERVICE' | 'METHOD'>('SERVICE');
  const [monthlyScope, setMonthlyScope] = useState<'COMBINED' | 'CABLE' | 'INTERNET'>('COMBINED');

  const dailyData = useMemo(() => {
    const sorted = summaries
      .slice()
      .sort((a, b) => a.collectionDate.localeCompare(b.collectionDate));
    const sliced = sorted.length > 31 ? sorted.slice(-31) : sorted;
    return sliced.map((s) => ({
      date: s.collectionDate,
      label: formatDateShort(s.collectionDate),
      Cable: Math.round(s.cableAmount),
      Internet: Math.round(s.internetAmount),
      Cash: Math.round(s.cashAmount),
      UPI: Math.round(s.upiAmount),
      total: Math.round(s.totalAmount),
      count: s.paymentCount,
    }));
  }, [summaries]);

  const dailySummaryStats = useMemo(() => {
    const total = dailyData.reduce((s, d) => s + d.total, 0);
    const avg = dailyData.length > 0 ? Math.round(total / dailyData.length) : 0;
    const peak = dailyData.reduce<{ label: string; total: number } | null>(
      (best, d) => (!best || d.total > best.total ? { label: d.label, total: d.total } : best),
      null,
    );
    return { total, avg, peak, days: dailyData.length };
  }, [dailyData]);

  const monthlyData = useMemo(() => {
    const monthSet = new Set<string>();
    const billedMap = new Map<string, { cable: number; internet: number }>();
    const collectedMap = new Map<string, { cable: number; internet: number }>();

    for (const b of bills) {
      monthSet.add(b.billingMonth);
      const curr = billedMap.get(b.billingMonth) ?? { cable: 0, internet: 0 };
      if (b.serviceType === 'CABLE') curr.cable += b.totalAmount;
      else curr.internet += b.totalAmount;
      billedMap.set(b.billingMonth, curr);
    }

    for (const p of payments) {
      if (p.approvalStatus !== 'APPROVED') continue;
      const ym = p.paymentDate.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym)) continue;
      monthSet.add(ym);
      const curr = collectedMap.get(ym) ?? { cable: 0, internet: 0 };
      curr.cable += p.cableAmount;
      curr.internet += p.internetAmount;
      collectedMap.set(ym, curr);
    }

    return Array.from(monthSet)
      .sort()
      .slice(-6)
      .map((ym) => {
        const billed = billedMap.get(ym) ?? { cable: 0, internet: 0 };
        const collected = collectedMap.get(ym) ?? { cable: 0, internet: 0 };
        const bVal =
          monthlyScope === 'CABLE'
            ? billed.cable
            : monthlyScope === 'INTERNET'
              ? billed.internet
              : billed.cable + billed.internet;
        const cVal =
          monthlyScope === 'CABLE'
            ? collected.cable
            : monthlyScope === 'INTERNET'
              ? collected.internet
              : collected.cable + collected.internet;
        const pct = bVal > 0 ? Math.min(100, Math.round((cVal / bVal) * 100)) : cVal > 0 ? 100 : 0;
        return {
          month: ym,
          label: formatMonthLabel(ym),
          Billed: Math.round(bVal),
          Collected: Math.round(cVal),
          pct,
        };
      });
  }, [bills, payments, monthlyScope]);

  const latestMonthRate = monthlyData.length > 0 ? monthlyData[monthlyData.length - 1] : null;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5">
      {/* Daily Collection Trend Chart */}
      <section className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-[0_1px_4px_rgba(15,23,42,0.04)] flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div>
            <h3 className="text-sm sm:text-base font-display font-bold text-slate-900 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#0d6efd]" />
              Daily Collection Trend
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {showAllMonths ? 'Recent collection days' : `${formatMonthLabel(selectedMonth)} approved totals`}
              {dailySummaryStats.days > 0 && (
                <> · Avg <strong className="font-mono text-slate-700">{formatINR(dailySummaryStats.avg)}</strong>/day</>
              )}
              {dailySummaryStats.peak && (
                <> · Peak <strong className="font-mono text-emerald-700">{formatINR(dailySummaryStats.peak.total)}</strong> ({dailySummaryStats.peak.label})</>
              )}
            </p>
          </div>

          <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200/80 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setDailyMode('SERVICE')}
              className={`px-2.5 py-1 rounded-md transition-colors ${
                dailyMode === 'SERVICE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Cable / Net
            </button>
            <button
              type="button"
              onClick={() => setDailyMode('METHOD')}
              className={`px-2.5 py-1 rounded-md transition-colors ${
                dailyMode === 'METHOD' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Cash / UPI
            </button>
          </div>
        </div>

        {dailyData.length === 0 ? (
          <div className="h-[240px] flex items-center justify-center rounded-xl bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-500">
            No approved daily collections recorded for this period yet.
          </div>
        ) : (
          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailyData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={formatAxisCompactINR}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<CurrencyTooltip />} cursor={{ fill: '#f1f5f9' }} />
                <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                {dailyMode === 'SERVICE' ? (
                  <>
                    <Bar dataKey="Cable" stackId="a" fill="#0d6efd" radius={[0, 0, 0, 0]} maxBarSize={32} />
                    <Bar dataKey="Internet" stackId="a" fill="#10a84d" radius={[5, 5, 0, 0]} maxBarSize={32} />
                  </>
                ) : (
                  <>
                    <Bar dataKey="Cash" stackId="a" fill="#091836" radius={[0, 0, 0, 0]} maxBarSize={32} />
                    <Bar dataKey="UPI" stackId="a" fill="#6366f1" radius={[5, 5, 0, 0]} maxBarSize={32} />
                  </>
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Monthly Billed vs Collected Trend Chart */}
      <section className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-[0_1px_4px_rgba(15,23,42,0.04)] flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div>
            <h3 className="text-sm sm:text-base font-display font-bold text-slate-900 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#10a84d]" />
              Monthly Billed vs Collected
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Last 6 billing months (approved payments only)
              {latestMonthRate && (
                <> · {latestMonthRate.label}: <strong className="font-mono text-emerald-700">{latestMonthRate.pct}%</strong> collected</>
              )}
            </p>
          </div>

          <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200/80 text-[11px] font-semibold">
            {(
              [
                { id: 'COMBINED', label: 'All' },
                { id: 'CABLE', label: 'Cable' },
                { id: 'INTERNET', label: 'Internet' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMonthlyScope(opt.id)}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  monthlyScope === opt.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {monthlyData.length === 0 ? (
          <div className="h-[240px] flex items-center justify-center rounded-xl bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-500">
            No monthly billing data available yet.
          </div>
        ) : (
          <>
            <div className="h-[205px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={formatAxisCompactINR}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip content={<CurrencyTooltip />} cursor={{ fill: '#f1f5f9' }} />
                  <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                  <Bar dataKey="Billed" fill="#94a3b8" radius={[5, 5, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="Collected" fill="#10a84d" radius={[5, 5, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
              {monthlyData.map((m) => (
                <div
                  key={m.month}
                  className="rounded-lg bg-slate-50 border border-slate-200/80 px-2 py-1.5 text-center"
                >
                  <p className="text-[10px] font-medium text-slate-500 truncate">{m.label}</p>
                  <p className="text-xs font-mono font-bold text-emerald-700 tabular-nums">{m.pct}%</p>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
