import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Trophy, Vote } from 'lucide-react';
import { api } from '../api';
import {
  Badge, Button, Card, Empty, ErrorState, Loading, PageTitle, SlaBadge, StatusBadge, cls
} from '../components/ui';
import { useAuth } from '../context/AuthContext';

export function Priorities() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [tick, setTick] = useState(Date.now());
  const { user, notify } = useAuth();

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api('/priorities'));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = window.setInterval(() => setTick(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const vote = async (issueId) => {
    setBusyId(issueId);
    try {
      await api(`/issues/${issueId}/vote`, { method: 'POST' });
      notify('Your priority vote is counted.');
      refresh();
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const end = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1);
  const days = Math.max(0, Math.ceil((end - tick) / 86400000));
  const isCitizen = user?.role === 'citizen';
  const remaining = data?.votesUsed != null ? Math.max(0, 5 - data.votesUsed) : null;

  return (
    <div className="mx-auto max-w-[1180px] px-4 py-8 sm:px-7">
      <PageTitle
        eyebrow="Monthly community vote"
        title="What should move first?"
        description="Five votes per resident, every month. Open issues with the strongest community support rise to the top of the city’s priority queue."
        action={
          <div className="rounded-2xl bg-navy-900 px-5 py-3 text-center text-white">
            <p className="text-2xl font-black">{days}<span className="ml-1 text-xs font-bold">days</span></p>
            <p className="text-[10px] font-semibold text-slate-300">until the month closes</p>
          </div>
        }
      />

      {isCitizen ? (
        <div className="mb-5 rounded-xl border border-teal-100 bg-teal-50 px-4 py-3 text-sm text-teal-900 dark:border-teal-900/40 dark:bg-teal-900/10 dark:text-teal-100">
          <Vote className="mr-2 inline" size={16} />
          You have used <b>{data?.votesUsed ?? '—'} of 5</b> priority votes this month
          {remaining !== null && ` (${remaining} remaining)`}. Each issue gets one vote from you.
        </div>
      ) : !user ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-800 dark:bg-[#102235]">
          <span className="text-slate-600 dark:text-slate-300">Sign in with a citizen account to cast your 5 monthly priority votes.</span>
          <Button to="/login" variant="secondary" className="!py-2 text-xs">Sign in to vote</Button>
        </div>
      ) : (
        <div className="mb-5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#102235] dark:text-slate-400">
          Signed in as {user.role}. Monthly priority voting is reserved for citizen accounts.
        </div>
      )}

      {error ? (
        <ErrorState message={error} retry={refresh} />
      ) : loading ? (
        <Loading />
      ) : data?.issues?.length ? (
        <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
          <div className="space-y-3">
            {data.issues.map((issue, index) => (
              <Card key={issue.id} className="flex flex-wrap items-center gap-4 p-4 sm:flex-nowrap sm:p-5">
                <span className={cls(
                  'grid h-11 w-11 shrink-0 place-items-center rounded-xl font-black',
                  index === 0 ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                    : index === 1 ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      : 'bg-slate-50 text-slate-500 dark:bg-slate-800/70 dark:text-slate-400'
                )}>
                  #{index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={issue.status} />
                    <Badge tone="teal">{issue.category}</Badge>
                    {issue.slaState && <SlaBadge state={issue.slaState} />}
                  </div>
                  <Link to={`/issues/${issue.id}`} className="mt-2 block truncate font-extrabold hover:text-teal-700 dark:hover:text-teal-300">
                    {issue.title}
                  </Link>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {issue.ward_name} · {issue.department_name || 'Unassigned'} · {issue.month_votes} monthly votes · {issue.upvotes} upvotes
                  </p>
                </div>
                <Button
                  variant="secondary"
                  className="shrink-0 px-3"
                  disabled={!isCitizen || busyId === issue.id || issue.viewerVoted || data.votesUsed >= 5 || ['Resolved', 'Rejected'].includes(issue.status)}
                  onClick={() => vote(issue.id)}
                >
                  <Vote size={15} />
                  {issue.viewerVoted ? 'Voted' : busyId === issue.id ? 'Voting…' : 'Vote'}
                </Button>
              </Card>
            ))}
          </div>

          <aside className="space-y-4">
            <Card className="p-5">
              <Trophy className="text-amber-500" size={22} />
              <h2 className="mt-4 font-extrabold">How the queue works</h2>
              <ol className="mt-3 space-y-3 text-xs leading-5 text-slate-500 dark:text-slate-400">
                <li><b className="text-teal-700 dark:text-teal-300">1.</b> Every citizen gets five votes each calendar month.</li>
                <li><b className="text-teal-700 dark:text-teal-300">2.</b> A vote can only be used once on an open report.</li>
                <li><b className="text-teal-700 dark:text-teal-300">3.</b> Officials see this same queue, sorted by citizen support.</li>
                <li><b className="text-teal-700 dark:text-teal-300">4.</b> Votes reset at the start of the next month.</li>
              </ol>
            </Card>
            <Card className="p-5">
              <h3 className="font-extrabold">Queue integrity</h3>
              <p className="mt-2 text-xs leading-5 text-slate-500 dark:text-slate-400">
                The server enforces each monthly limit and prevents duplicate votes. Resolved and rejected reports can no longer receive votes.
              </p>
            </Card>
          </aside>
        </div>
      ) : (
        <Card>
          <Empty icon={Vote} title="No open reports to vote on" detail="New community reports will appear here as soon as residents submit them." />
        </Card>
      )}
    </div>
  );
}
