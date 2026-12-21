import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, Bike, Check, Clock3, Droplets, Flag, Lightbulb, Search, X
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

export const categories = ['Pothole', 'Streetlight', 'Water Leak', 'Garbage', 'Drainage', 'Other'];
export const statuses = ['Reported', 'Acknowledged', 'In Progress', 'Resolved', 'Rejected'];
export const nextStatuses = {
  Reported: ['Acknowledged', 'Rejected'],
  Acknowledged: ['In Progress', 'Rejected'],
  'In Progress': ['Resolved', 'Rejected']
};

export const statusClass = {
  Reported: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-950/40 dark:text-red-300 dark:ring-red-800/60',
  Acknowledged: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-800/60',
  'In Progress': 'bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:ring-blue-800/60',
  Resolved: 'bg-teal-50 text-teal-800 ring-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:ring-teal-800/60',
  Rejected: 'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700'
};

export const slaClass = {
  within: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-800/60',
  near: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-800/60',
  overdue: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-950/40 dark:text-red-300 dark:ring-red-800/60'
};

export const categoryIcon = {
  Pothole: Bike,
  Streetlight: Lightbulb,
  'Water Leak': Droplets,
  Garbage: Activity,
  Drainage: Droplets,
  Other: Flag
};

export const cls = (...parts) => parts.filter(Boolean).join(' ');

export function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(value)) {
    return new Date(`${value.replace(' ', 'T')}Z`);
  }
  return new Date(value);
}

export const formatDate = (date, opts = { month: 'short', day: 'numeric', year: 'numeric' }) => {
  const parsed = parseDate(date);
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toLocaleDateString('en-IN', opts) : '—';
};

export const formatDateTime = (date) => {
  const parsed = parseDate(date);
  return parsed && !Number.isNaN(parsed.getTime())
    ? parsed.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
    : '—';
};

export const formatHours = (hours) => {
  if (hours == null) return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  return hours < 24 ? `${hours.toFixed(1)} hr` : `${Math.floor(hours / 24)} days`;
};

export function useResource(path, dependencies = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api(path));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...dependencies]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { data, loading, error, refresh };
}

export function Avatar({ name, size = 'sm' }) {
  const initials = (name || 'CG').split(' ').filter(Boolean).map(part => part[0]).slice(0, 2).join('').toUpperCase();
  return (
    <span className={cls(
      'grid shrink-0 place-items-center rounded-full bg-teal-100 font-bold text-teal-800 dark:bg-teal-900/50 dark:text-teal-200',
      size === 'lg' ? 'h-16 w-16 text-xl' : 'h-8 w-8 text-[11px]'
    )}>
      {initials}
    </span>
  );
}

export function Badge({ children, tone = 'neutral', className = '' }) {
  const tones = {
    neutral: 'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
    teal: 'bg-teal-50 text-teal-800 ring-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:ring-teal-800/60',
    amber: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-800/60',
    red: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-950/50 dark:text-red-300 dark:ring-red-800/60',
    green: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-800/60'
  };
  return (
    <span className={cls('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ring-inset', tones[tone] || tones.neutral, className)}>
      {children}
    </span>
  );
}

export function StatusBadge({ status }) {
  return <Badge className={statusClass[status]}>{status}</Badge>;
}

export function SlaBadge({ state }) {
  return (
    <Badge className={slaClass[state]}>
      <Clock3 size={11} />
      {state === 'overdue' ? 'Overdue' : state === 'near' ? 'Near SLA' : 'Within SLA'}
    </Badge>
  );
}

export function Card({ children, className = '', ...props }) {
  return (
    <section className={cls('rounded-2xl border border-slate-200/80 bg-white shadow-card dark:border-slate-800 dark:bg-[#102235]', className)} {...props}>
      {children}
    </section>
  );
}

export function Button({ children, variant = 'primary', className = '', to, type, ...props }) {
  const variants = {
    primary: 'bg-teal-600 text-white hover:bg-teal-700 focus:ring-teal-300 dark:focus:ring-teal-800',
    secondary: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700/80',
    dark: 'bg-navy-900 text-white hover:bg-navy-800',
    danger: 'bg-red-600 text-white hover:bg-red-700',
    ghost: 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
  };
  const classes = cls(
    'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition focus:outline-none focus:ring-4 disabled:cursor-not-allowed disabled:opacity-50',
    variants[variant],
    className
  );
  if (to) return <Link to={to} className={classes} {...props}>{children}</Link>;
  return <button type={type || 'button'} className={classes} {...props}>{children}</button>;
}

export function PageTitle({ eyebrow, title, description, action }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && (
          <p className="mb-2 text-[11px] font-extrabold uppercase tracking-[.18em] text-teal-700 dark:text-teal-400">
            {eyebrow}
          </p>
        )}
        <h1 className="text-3xl font-extrabold tracking-tight text-navy-900 dark:text-white sm:text-[38px]">
          {title}
        </h1>
        {description && (
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500 dark:text-slate-400">
            {description}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

export function Loading({ label = 'Loading civic updates…' }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#102235]">
      <div className="skeleton h-4 w-36 rounded" />
      <div className="skeleton h-8 w-2/3 rounded" />
      <div className="skeleton h-3 w-full rounded" />
      <div className="skeleton h-3 w-4/5 rounded" />
    </div>
  );
}

export function ErrorState({ message, retry }) {
  return (
    <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
      <b>We couldn’t load this view.</b>
      <p className="mt-1">{message}</p>
      {retry && <Button className="mt-3" variant="secondary" onClick={retry}>Try again</Button>}
    </div>
  );
}

export function Empty({ icon: Icon = Search, title, detail, action }) {
  return (
    <div className="grid min-h-56 place-items-center px-6 py-10 text-center">
      <div>
        <span className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300">
          <Icon size={22} />
        </span>
        <h3 className="font-bold text-navy-900 dark:text-white">{title}</h3>
        <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">{detail}</p>
        {action && <div className="mt-4">{action}</div>}
      </div>
    </div>
  );
}

export function StatCard({ icon: Icon, label, value, detail, accent = 'teal' }) {
  const color = accent === 'amber'
    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
    : accent === 'blue'
      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
      : accent === 'red'
        ? 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
        : 'bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300';
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between">
        <span className={cls('grid h-10 w-10 place-items-center rounded-xl', color)}>
          <Icon size={19} />
        </span>
        {detail && <span className="text-[11px] font-semibold text-slate-400">{detail}</span>}
      </div>
      <p className="mt-5 break-words text-xl font-extrabold tracking-tight text-navy-900 dark:text-white lg:text-2xl">{value}</p>
      <p className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</p>
    </Card>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="mb-5 block">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[11px] text-slate-400">{hint}</span>}
    </label>
  );
}

export function Toast() {
  const { toast, dismissToast } = useAuth();
  if (!toast) return null;
  const isError = toast.type === 'error';
  const isInfo = toast.type === 'info';
  return (
    <div
      role="status"
      aria-live="polite"
      className={cls(
        'toast-message',
        isError ? 'border-red-200 dark:border-red-800/70' : isInfo ? 'border-blue-200 dark:border-blue-800/70' : 'border-teal-200 dark:border-teal-800/70'
      )}
    >
      <span className={cls(
        'grid h-8 w-8 shrink-0 place-items-center rounded-full',
        isError ? 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300' : isInfo ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300' : 'bg-teal-100 text-teal-700 dark:bg-teal-900/50 dark:text-teal-300'
      )}>
        {isError ? <X size={15} /> : <Check size={15} />}
      </span>
      <p className="flex-1 text-sm font-semibold text-slate-800 dark:text-slate-100">{toast.message}</p>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={dismissToast}
        className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
      >
        <X size={14} />
      </button>
    </div>
  );
}
