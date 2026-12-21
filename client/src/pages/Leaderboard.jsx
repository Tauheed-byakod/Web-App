import { useState } from 'react';
import { ArrowDownRight, ExternalLink } from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis
} from 'recharts';
import {
  Badge, Button, Card, ErrorState, Loading, PageTitle, cls, useResource
} from '../components/ui';
import { useAuth } from '../context/AuthContext';

export function Leaderboard() {
  const { notify } = useAuth();
  const [period, setPeriod] = useState('month');
  const [kind, setKind] = useState('departments');
  const { data, loading, error, refresh } = useResource(`/leaderboard?period=${period}`, [period]);
  const rows = data?.[kind] || [];
  const chartData = rows.map(row => ({
    name: row.name.replace(' Department', '').replace(' Ward', ''),
    response: row.avg_response,
    resolve: row.avg_resolution,
    score: row.accountability_score,
    rate: row.resolution_rate
  }));
  const worst = [...(data?.[kind] || [])].sort((a, b) => b.overdue - a.overdue).slice(0, 3);

  const share = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}/leaderboard`);
      notify('Public leaderboard link copied.');
    } catch {
      notify('Copy the page URL from your browser to share this leaderboard.', 'error');
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-8 sm:px-7">
      <PageTitle
        eyebrow="Public accountability · Metro City"
        title="Who is getting it done?"
        description="A transparent scorecard for every department and ward. The score weighs response speed, resolution time, resolution rate and overdue backlog."
        action={<Button variant="secondary" onClick={share}><ExternalLink size={15} /> Share leaderboard</Button>}
      />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="segmented">
          {[['month', 'This month'], ['quarter', 'Last 3 months'], ['all', 'All time']].map(([value, label]) => (
            <button type="button" key={value} onClick={() => setPeriod(value)} className={period === value ? 'active' : ''}>
              {label}
            </button>
          ))}
        </div>
        <div className="segmented">
          {[['departments', 'Departments'], ['wards', 'Wards']].map(([value, label]) => (
            <button type="button" key={value} onClick={() => setKind(value)} className={kind === value ? 'active' : ''}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <ErrorState message={error} retry={refresh} />
      ) : loading ? (
        <Loading />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
            <div className="grid gap-4 sm:grid-cols-3">
              {rows.slice(0, 3).map((row, index) => (
                <Card key={row.id} className={cls('relative overflow-hidden p-5', index === 0 && 'border-amber-200 dark:border-amber-700/60')}>
                  <span className={cls(
                    'absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-xl font-black',
                    index === 0 ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                      : index === 1 ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        : 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300'
                  )}>
                    {index === 0 ? '🥇' : index === 1 ? '🥈' : '🥉'}
                  </span>
                  <p className="text-[10px] font-extrabold uppercase tracking-[.16em] text-slate-400">
                    #{index + 1} {kind === 'wards' ? 'ward' : 'department'}
                  </p>
                  <h2 className="mt-4 max-w-[78%] text-lg font-extrabold leading-tight">{row.name}</h2>
                  <div className="mt-4 flex items-end justify-between">
                    <p className="text-4xl font-black tracking-tight text-teal-700 dark:text-teal-300">
                      {row.accountability_score}<span className="text-base text-slate-400">/100</span>
                    </p>
                    <span className="text-right text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {row.resolution_rate}%<br />resolved
                    </span>
                  </div>
                  <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className="h-full rounded-full bg-teal-500" style={{ width: `${row.accountability_score}%` }} />
                  </div>
                  <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
                    {row.total} reports · {row.overdue} overdue
                  </p>
                </Card>
              ))}
            </div>

            <Card className="border-red-100 bg-red-50/50 p-5 dark:border-red-900/30 dark:bg-red-950/10">
              <div className="flex items-center gap-2">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300">
                  <ArrowDownRight size={17} />
                </span>
                <div>
                  <p className="text-sm font-extrabold text-red-900 dark:text-red-200">Backlog to watch</p>
                  <p className="text-[10px] font-semibold text-red-700/70 dark:text-red-300/70">Most overdue reports</p>
                </div>
              </div>
              <div className="mt-4 space-y-3">
                {worst.map((row, index) => (
                  <div key={row.id} className="flex items-center justify-between border-b border-red-100 pb-3 last:border-0 dark:border-red-900/30">
                    <span className="text-xs font-bold">{index + 1}. {row.name}</span>
                    <Badge tone="red">{row.overdue} overdue</Badge>
                  </div>
                ))}
              </div>
              <p className="mt-1 text-[10px] leading-4 text-red-800/70 dark:text-red-300/70">
                This is a public service backlog view—not a ranking of individual staff.
              </p>
            </Card>
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <Card className="p-5">
              <div className="mb-4">
                <h2 className="font-extrabold">Average response time</h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Hours between report and first acknowledgement. Lower is faster.
                </p>
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 8, left: -20, bottom: 15 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b833" />
                    <XAxis dataKey="name" angle={-20} textAnchor="end" interval={0} height={54} tick={{ fontSize: 10, fill: '#94a3b8' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0b1c2d', border: '1px solid #263e50', borderRadius: 12, color: '#f8fafc', fontSize: 12 }}
                      itemStyle={{ color: '#5eead4' }}
                    />
                    <Bar dataKey="response" name="Response hours" fill="#0e9f91" radius={[6, 6, 0, 0]} maxBarSize={40} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-5">
              <div className="mb-4">
                <h2 className="font-extrabold">Reports over time</h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Monthly reports received and issues resolved.
                </p>
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data?.trend || []} margin={{ top: 8, right: 8, left: -20, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b833" />
                    <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0b1c2d', border: '1px solid #263e50', borderRadius: 12, color: '#f8fafc', fontSize: 12 }}
                    />
                    <Line type="monotone" dataKey="reported" name="Reported" stroke="#0e9f91" strokeWidth={3} dot={false} />
                    <Line type="monotone" dataKey="resolved" name="Resolved" stroke="#f59e0b" strokeWidth={3} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <Card className="mt-5 overflow-hidden">
            <div className="border-b border-slate-100 p-5 dark:border-slate-800">
              <h2 className="font-extrabold">{kind === 'departments' ? 'Department scorecard' : 'Ward scorecard'}</h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Sorted by Accountability Score. SLA overdue counts update against issue category targets.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Rank &amp; name</th>
                    <th>Score</th>
                    <th>Total</th>
                    <th>Avg. response</th>
                    <th>Avg. resolution</th>
                    <th>Resolution rate</th>
                    <th>Overdue</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={row.id}>
                      <td><b className="mr-2 text-slate-400">#{index + 1}</b><b>{row.name}</b></td>
                      <td><span className="font-extrabold text-teal-700 dark:text-teal-300">{row.accountability_score}</span></td>
                      <td>{row.total}</td>
                      <td>{row.avg_response} hrs</td>
                      <td>{row.avg_resolution} hrs</td>
                      <td>{row.resolution_rate}%</td>
                      <td><Badge tone={row.overdue ? 'red' : 'green'}>{row.overdue}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t border-slate-100 px-5 py-3 text-[10px] leading-5 text-slate-400 dark:border-slate-800">
              Formula: 25% response speed (100 − average response hours ÷ 2) + 25% resolution speed (100 − average resolution hours ÷ 12) + 40% resolution rate + 10% SLA compliance (1 − overdue ÷ total). Each component is clamped from 0 to 100. Empty performance history is neutral (50).
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
