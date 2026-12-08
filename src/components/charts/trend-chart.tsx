'use client';

import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { formatINR } from '@/lib/utils';

export interface Point { bucket: string; revenue?: number; orders?: number; count?: number; amount?: number }

// Axis labels are text, so they take a text token rather than a border one:
// `border-hi` is near-invisible against a light page.
const AXIS = {
  stroke: 'var(--color-fg-subtle)',
  fontSize: 11,
  tickLine: false,
  axisLine: { stroke: 'var(--color-border)' },
} as const;
const tooltipStyle = {
  background: 'var(--color-surface)', border: '1px solid var(--color-border-hi)',
  borderRadius: 8, fontSize: 12, color: 'var(--color-fg)',
  boxShadow: '0 8px 24px oklch(0 0 0 / 0.18)',
} as const;

const PALETTE = [
  'var(--color-brand)', 'var(--color-info)', 'var(--color-ok)',
  'var(--color-warn)', 'var(--color-danger)', 'var(--color-brand-hi)',
];

function shortDate(bucket: unknown): string {
  const value = String(bucket ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return new Date(`${value}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function RevenueTrend({ data, height = 240 }: { data: Point[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="io-rev" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-brand)" stopOpacity={0.45} />
            <stop offset="100%" stopColor="var(--color-brand)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="bucket" {...AXIS} tickFormatter={shortDate} minTickGap={24} />
        <YAxis {...AXIS} width={64} tickFormatter={(v: number) => formatINR(Number(v), { compact: true })} />
        <Tooltip
          contentStyle={tooltipStyle}
          labelFormatter={shortDate}
          formatter={(v, name) => [name === 'revenue' ? formatINR(Number(v)) : String(v), name === 'revenue' ? 'Revenue' : 'Orders']}
        />
        <Area type="monotone" dataKey="revenue" stroke="var(--color-brand)" strokeWidth={2} fill="url(#io-rev)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function OrdersTrend({ data, height = 220 }: { data: Point[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="bucket" {...AXIS} tickFormatter={shortDate} minTickGap={24} />
        <YAxis {...AXIS} width={40} allowDecimals={false} />
        <Tooltip contentStyle={tooltipStyle} labelFormatter={shortDate} />
        <Line type="monotone" dataKey="orders" stroke="var(--color-info)" strokeWidth={2} dot={false} name="Orders" />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function CategoryBars({
  data, valueKey = 'revenue', money = true, height = 260,
}: { data: Point[]; valueKey?: 'revenue' | 'count' | 'amount'; money?: boolean; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }}>
        <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" horizontal={false} />
        <XAxis
          type="number"
          {...AXIS}
          tickFormatter={(v: number) => (money ? formatINR(Number(v), { compact: true }) : String(v))}
        />
        <YAxis type="category" dataKey="bucket" {...AXIS} width={132} />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(v) => (money ? formatINR(Number(v)) : String(v))}
        />
        <Bar dataKey={valueKey} radius={[0, 4, 4, 0]} barSize={16}>
          {data.map((d, i) => (
            <Cell key={d.bucket} fill={PALETTE[i % PALETTE.length]} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function ChannelBars({ data, height = 220 }: { data: Point[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="bucket" {...AXIS} />
        <YAxis {...AXIS} width={64} tickFormatter={(v: number) => formatINR(Number(v), { compact: true })} />
        <Tooltip contentStyle={tooltipStyle} formatter={(v) => formatINR(Number(v))} />
        <Legend wrapperStyle={{ fontSize: 11 }} />
        <Bar dataKey="revenue" name="Revenue" fill="var(--color-brand)" radius={[4, 4, 0, 0]} barSize={38} />
      </BarChart>
    </ResponsiveContainer>
  );
}
