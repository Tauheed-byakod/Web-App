import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Award, Bell, CheckCircle2, Clock3, Flag, LoaderCircle, LogIn, Map, MapPin, Plus, Users } from 'lucide-react';
import { DEMO_MODE_ENABLED, api } from '../api';
import { IssueCard } from '../components/IssueCard';
import {
  Avatar, Badge, Button, Card, Empty, ErrorState, Field, Loading, PageTitle, StatCard,
  cls, formatDateTime, useResource
} from '../components/ui';
import { useAuth } from '../context/AuthContext';

export function MyReports() {
  const { data, loading, error, refresh } = useResource('/issues?mine=true&limit=200');
  const [tab, setTab] = useState('all');
  const issues = data?.issues || [];

  const filtered = useMemo(() => {
    if (tab === 'open') return issues.filter(i => !['Resolved', 'Rejected'].includes(i.status));
    if (tab === 'resolved') return issues.filter(i => i.status === 'Resolved');
    return issues;
  }, [issues, tab]);

  return (
    <div className="mx-auto max-w-[1120px] px-4 py-8 sm:px-7">
      <PageTitle
        eyebrow="Your civic footprint"
        title="My reports"
        description="Follow the status, department response and community support for every issue you have raised."
        action={<Button to="/report"><Plus size={15} /> New report</Button>}
      />
      {error ? (
        <ErrorState message={error} retry={refresh} />
      ) : loading ? (
        <Loading />
      ) : issues.length ? (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-3">
            <StatCard icon={Flag} label="Reports submitted" value={issues.length} />
            <StatCard icon={CheckCircle2} label="Resolved" value={issues.filter(i => i.status === 'Resolved').length} accent="blue" />
            <StatCard icon={Clock3} label="Still open" value={issues.filter(i => !['Resolved', 'Rejected'].includes(i.status)).length} accent="amber" />
          </div>
          <div className="mb-4 flex justify-end">
            <div className="segmented">
              {[['all', 'All'], ['open', 'Open'], ['resolved', 'Resolved']].map(([key, label]) => (
                <button type="button" key={key} onClick={() => setTab(key)} className={tab === key ? 'active' : ''}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {filtered.length ? (
            <div className="space-y-3">{filtered.map(issue => <IssueCard key={issue.id} issue={issue} />)}</div>
          ) : (
            <Card><Empty icon={Flag} title="No reports in this view" detail="Try switching back to All to see your other submissions." /></Card>
          )}
        </>
      ) : (
        <Card>
          <Empty
            icon={Flag}
            title="No reports yet"
            detail="When you report a local issue, it will appear here with its public response timeline."
            action={<Button to="/report">Report your first issue</Button>}
          />
        </Card>
      )}
    </div>
  );
}

export function NotificationsPage({ onReadChange }) {
  const { notify } = useAuth();
  const { data, loading, error, refresh } = useResource('/notifications');

  const markAll = async () => {
    try {
      await api('/notifications/read-all', { method: 'PATCH' });
      refresh();
      onReadChange?.();
      notify('All notifications marked as read.');
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  const markOne = async (item) => {
    if (item.is_read) return;
    try {
      await api(`/notifications/${item.id}/read`, { method: 'PATCH' });
      onReadChange?.();
    } catch {
      // Ignore navigation race
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-7">
      <PageTitle
        eyebrow="Your inbox"
        title="Notifications"
        description="Status changes on reports you filed, upvoted or voted for."
        action={data?.unread > 0 && <Button variant="secondary" onClick={markAll}>Mark all read</Button>}
      />
      {error ? (
        <ErrorState message={error} retry={refresh} />
      ) : loading ? (
        <Loading />
      ) : data?.notifications?.length ? (
        <div className="space-y-2">
          {data.notifications.map(item => (
            <Link
              key={item.id}
              to={item.issue_id ? `/issues/${item.issue_id}` : '#'}
              onClick={() => markOne(item)}
              className={cls(
                'flex gap-3 rounded-2xl border p-4 transition hover:border-teal-200',
                item.is_read
                  ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-[#102235]'
                  : 'border-teal-200 bg-teal-50/50 dark:border-teal-900/50 dark:bg-teal-950/10'
              )}
            >
              <span className={cls(
                'mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-xl',
                item.is_read ? 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400' : 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-300'
              )}>
                <Bell size={16} />
              </span>
              <div className="flex-1">
                <p className="text-sm font-bold">{item.message}</p>
                <p className="mt-1 text-xs text-slate-400">{formatDateTime(item.created_at)}</p>
              </div>
              {!item.is_read && <span className="mt-2 h-2 w-2 rounded-full bg-teal-600" />}
            </Link>
          ))}
        </div>
      ) : (
        <Card><Empty icon={Bell} title="No notifications yet" detail="Updates to reports you follow will appear here." /></Card>
      )}
    </div>
  );
}

export function Profile() {
  const { data, loading, error, refresh } = useResource('/profile');
  const citizens = useResource('/leaderboard/citizens');

  return (
    <div className="mx-auto max-w-[1120px] px-4 py-8 sm:px-7">
      <PageTitle
        eyebrow="Account profile"
        title="Your local impact"
        description="Every report, upvote and priority vote helps build a clearer picture of what your neighbourhood needs."
      />
      {error ? (
        <ErrorState message={error} retry={refresh} />
      ) : loading ? (
        <Loading />
      ) : (
        <>
          <Card className="flex flex-wrap items-center gap-5 p-6">
            <Avatar name={data.user.name} size="lg" />
            <div className="min-w-[220px] flex-1">
              <h2 className="text-2xl font-extrabold">{data.user.name}</h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                {data.user.email} · Metro City {data.user.role}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {data.badges.map(badge => <Badge key={badge} tone="teal"><Award size={12} />{badge}</Badge>)}
              </div>
            </div>
            <div className="rounded-2xl bg-teal-50 px-5 py-4 text-center dark:bg-teal-900/20">
              <p className="text-3xl font-black text-teal-800 dark:text-teal-300">{data.points}</p>
              <p className="text-[10px] font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">citizen points</p>
            </div>
          </Card>

          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <StatCard icon={Flag} label="Reports submitted" value={data.reports} />
            <StatCard icon={CheckCircle2} label="Reports resolved" value={data.resolved} accent="blue" />
            <StatCard
              icon={Users}
              label="Community contributor"
              value={data.points >= 100 ? 'City Guardian' : data.points >= 50 ? 'Neighbourhood Hero' : data.points >= 20 ? 'Active Citizen' : 'Newcomer'}
              accent="amber"
            />
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_340px]">
            <Card className="overflow-hidden">
              <div className="border-b border-slate-100 p-5 dark:border-slate-800">
                <h2 className="font-extrabold">Citizen leaderboard</h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Recognition for residents who keep showing up.</p>
              </div>
              {citizens.loading ? <Loading /> : citizens.error ? <p className="p-5 text-sm text-red-700">{citizens.error}</p> : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(citizens.data?.citizens || []).map((person, index) => (
                    <div key={person.id} className="flex items-center gap-3 px-5 py-3">
                      <span className="w-6 text-xs font-extrabold text-slate-400">#{index + 1}</span>
                      <Avatar name={person.name} />
                      <span className="flex-1 text-sm font-bold">{person.name}</span>
                      <span className="text-xs font-extrabold text-teal-700 dark:text-teal-300">{person.points} pts</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-5">
              <h2 className="font-extrabold">How to level up</h2>
              <div className="mt-4 space-y-3">
                {[
                  ['Newcomer', 'Get started', '0+'],
                  ['Active Citizen', 'Stay involved', '20+'],
                  ['Neighbourhood Hero', 'Build momentum', '50+'],
                  ['City Guardian', 'Lead by example', '100+']
                ].map(([badge, tip, pts]) => (
                  <div key={badge} className="flex items-center justify-between rounded-xl bg-slate-50 p-3 dark:bg-slate-800/70">
                    <div>
                      <p className="text-xs font-extrabold">{badge}</p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">{tip}</p>
                    </div>
                    <Badge tone="teal">{pts} pts</Badge>
                  </div>
                ))}
              </div>
              <p className="mt-4 text-[10px] leading-4 text-slate-400">
                +10 for a report · +25 when your report is resolved · +1 for an upvote · +2 for a priority vote.
              </p>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

export function AuthPage({ register = false }) {
  const { signIn, register: signup, notify } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async event => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      await (register ? signup(form) : signIn(form));
      notify(register ? 'Welcome to the neighbourhood.' : 'Welcome back.');
      navigate('/dashboard');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto grid min-h-[calc(100vh-140px)] max-w-[1000px] items-center gap-8 px-4 py-10 sm:px-7 lg:grid-cols-[.85fr_1.15fr]">
      <div className="hidden rounded-[28px] bg-navy-900 p-9 text-white lg:block">
        <MapPin className="text-teal-300" size={28} />
        <h2 className="mt-6 text-3xl font-black leading-tight">A better city starts with a report.</h2>
        <p className="mt-4 text-sm leading-7 text-slate-300">
          Join your neighbours in bringing local issues into the open—and keeping the response on the record.
        </p>
        <div className="mt-8 flex gap-2">
          {[1, 2, 3].map(v => <span key={v} className="h-1.5 flex-1 rounded-full bg-teal-500/70" />)}
          <span className="h-1.5 flex-1 rounded-full bg-white/15" />
        </div>
        <p className="mt-2 text-[10px] text-slate-400">Metro City · 8 wards · one shared public record</p>
      </div>

      <Card className="mx-auto w-full max-w-[500px] p-6 sm:p-9">
        <p className="eyebrow">{register ? 'Join the city conversation' : 'Good to have you back'}</p>
        <h1 className="mt-2 text-3xl font-extrabold">{register ? 'Create your account' : 'Sign in to CivicGaps'}</h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          {register ? 'Start reporting and supporting local improvements.' : 'Pick up where your neighbourhood left off.'}
        </p>

        {error && (
          <p role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
            {error}
          </p>
        )}

        <form className="mt-6" onSubmit={submit}>
          {register && (
            <Field label="Your name">
              <input
                className="field-control"
                required
                minLength="2"
                maxLength="80"
                autoComplete="name"
                value={form.name}
                onChange={event => setForm({ ...form, name: event.target.value })}
                placeholder="Asha Rao"
              />
            </Field>
          )}
          <Field label="Email address">
            <input
              className="field-control"
              required
              type="email"
              autoComplete="email"
              value={form.email}
              onChange={event => setForm({ ...form, email: event.target.value })}
              placeholder="you@example.com"
            />
          </Field>
          <Field label="Password">
            <input
              className="field-control"
              required
              type="password"
              minLength="6"
              autoComplete={register ? 'new-password' : 'current-password'}
              value={form.password}
              onChange={event => setForm({ ...form, password: event.target.value })}
              placeholder="At least 6 characters"
            />
          </Field>
          <Button type="submit" className="mt-1 w-full" disabled={loading}>
            {loading ? <LoaderCircle className="animate-spin" size={16} /> : <LogIn size={16} />}
            {register ? 'Create account' : 'Sign in'}
          </Button>
        </form>

        <p className="mt-5 text-center text-sm text-slate-500 dark:text-slate-400">
          {register ? 'Already registered?' : 'New to CivicGaps?'}{' '}
          <Link className="font-bold text-teal-700 hover:underline dark:text-teal-300" to={register ? '/login' : '/register'}>
            {register ? 'Sign in' : 'Create an account'}
          </Link>
        </p>

        {!register && DEMO_MODE_ENABLED && (
          <div className="mt-6 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-500 dark:bg-slate-800/70 dark:text-slate-400">
            <b className="text-slate-700 dark:text-slate-200">Presentation demo</b><br />
            Use the floating Demo Mode panel to switch between resident, official and admin accounts.
          </div>
        )}
      </Card>
    </div>
  );
}

export function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-5 py-24 text-center">
      <MapPin className="mx-auto text-teal-700 dark:text-teal-300" size={28} />
      <h1 className="mt-4 text-3xl font-black">That page is off the map.</h1>
      <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">The link may have changed, but the city is still here.</p>
      <Button to="/explore" className="mt-6"><Map size={15} /> Explore reports</Button>
    </div>
  );
}
