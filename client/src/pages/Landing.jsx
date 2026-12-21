import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Activity, ArrowRight, Map, MapPin, Radio, Shield, Users } from 'lucide-react';
import { LocationMap } from '../components/MapPicker';
import { Badge, Button, Card, Loading, cls, formatHours, useResource } from '../components/ui';

function HeroMetric({ label, value }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[.06] px-4 py-4">
      <p className="text-xl font-extrabold text-white sm:text-2xl">{value}</p>
      <p className="mt-1 text-[11px] font-semibold text-slate-300">{label}</p>
    </div>
  );
}

export function Landing() {
  const { data, loading } = useResource('/stats');
  const leaderboard = useResource('/leaderboard?period=all');
  const previewIssues = useResource('/issues?limit=25');
  const top = (leaderboard.data?.departments || []).slice(0, 3);
  const hours = data?.responseHours || 0;

  return (
    <div>
      <section className="hero-section overflow-hidden">
        <div className="hero-grid-pattern" />
        <div className="relative mx-auto grid max-w-[1280px] items-center gap-10 px-5 py-16 sm:px-8 sm:py-24 lg:grid-cols-[1.05fr_.95fr] lg:py-28">
          <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55 }}>
            <Badge className="border border-white/15 bg-white/10 text-teal-100 ring-0">
              <span className="live-dot" /> A clearer view of city services
            </Badge>
            <h1 className="mt-6 max-w-2xl text-[42px] font-black leading-[1.06] tracking-[-.045em] text-white sm:text-6xl lg:text-[68px]">
              Report it.<br /><span className="text-teal-300">Track it.</span><br />Make them fix it.
            </h1>
            <p className="mt-6 max-w-xl text-base leading-7 text-slate-300 sm:text-lg">
              The pothole on your commute. The streetlight on your block. Put every issue on the map—and every response on the record.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button to="/report" className="bg-teal-500 px-5 py-3 hover:bg-teal-400">
                Report an issue <ArrowRight size={17} />
              </Button>
              <Button to="/explore" variant="secondary" className="border-white/20 bg-white/5 px-5 py-3 text-white hover:bg-white/10 dark:border-white/20 dark:bg-white/5 dark:hover:bg-white/10">
                Explore the map <Map size={17} />
              </Button>
            </div>
            <p className="mt-5 text-xs text-slate-400">No account? Browse every report and department score publicly.</p>
          </motion.div>

          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.65, delay: 0.1 }} className="relative">
            <div className="absolute -inset-8 rounded-[40px] bg-teal-500/10 blur-3xl" />
            <div className="relative rounded-[26px] border border-white/10 bg-white/5 p-3 shadow-2xl backdrop-blur">
              <div className="relative overflow-hidden rounded-[19px] border border-white/10 bg-[#dce9e8]">
                <LocationMap
                  issues={previewIssues.data?.issues || []}
                  center={[12.9716, 77.5946]}
                  interactive={false}
                  staticPreview
                  height="355px"
                  zoom={12}
                />
                <div className="absolute bottom-4 left-4 z-[500] rounded-2xl border border-white/80 bg-white/95 p-3.5 shadow-xl dark:border-slate-700 dark:bg-[#102235]/95">
                  <div className="flex items-center gap-3">
                    <span className="grid h-10 w-10 place-items-center rounded-xl bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-300">
                      <MapPin size={19} />
                    </span>
                    <div>
                      <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">On the map today</p>
                      <p className="text-xl font-extrabold text-navy-900 dark:text-white">
                        {loading ? '—' : (data?.reported || 0).toLocaleString()} public reports
                      </p>
                    </div>
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between px-3 py-3">
                <div className="flex -space-x-2">
                  {['AR', 'MN', 'RS', '+'].map((initial, i) => (
                    <span
                      key={initial}
                      className={cls(
                        'grid h-8 w-8 place-items-center rounded-full border-2 border-[#10283b] text-[9px] font-extrabold',
                        i === 3 ? 'bg-teal-500 text-white' : 'bg-slate-200 text-navy-900'
                      )}
                    >
                      {initial}
                    </span>
                  ))}
                </div>
                <span className="text-xs font-semibold text-slate-300">Powered by local voices</span>
                <span className="flex items-center gap-1.5 text-xs font-bold text-teal-200">
                  <span className="live-dot" /> Live tracker
                </span>
              </div>
            </div>
          </motion.div>
        </div>

        <div className="relative mx-auto grid max-w-[1280px] grid-cols-2 gap-3 px-5 pb-9 sm:grid-cols-4 sm:px-8">
          <HeroMetric label="Issues reported" value={data?.reported ?? '—'} />
          <HeroMetric label="Issues resolved" value={data?.resolved ?? '—'} />
          <HeroMetric label="Avg. first response" value={data ? formatHours(hours) : '—'} />
          <HeroMetric label="Wards covered" value={data?.wards ?? '—'} />
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-5 py-16 sm:px-8 sm:py-20">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Accountability, in the open</p>
            <h2 className="section-title">Performance you can measure.</h2>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-500 dark:text-slate-400">
              Every department gets the same public scorecard: how fast they respond, how much they resolve, and what is still overdue.
            </p>
          </div>
          <Link to="/leaderboard" className="inline-flex items-center gap-2 text-sm font-bold text-teal-700 hover:underline dark:text-teal-300">
            See the full leaderboard <ArrowRight size={16} />
          </Link>
        </div>
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {leaderboard.loading ? (
            <>
              <Loading />
              <Loading />
              <Loading />
            </>
          ) : (
            top.map((item, index) => (
              <Card key={item.id} className="flex items-center gap-4 p-5">
                <span className={cls(
                  'grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-xl font-black',
                  index === 0 ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                    : index === 1 ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      : 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300'
                )}>
                  {['01', '02', '03'][index]}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-extrabold text-navy-900 dark:text-white">{item.name}</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {item.resolution_rate}% resolved · {item.overdue} overdue
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xl font-black text-teal-700 dark:text-teal-300">{item.accountability_score}</p>
                  <p className="text-[10px] font-bold uppercase text-slate-400">score</p>
                </div>
              </Card>
            ))
          )}
        </div>
      </section>

      <section className="bg-white py-16 dark:bg-[#0d1e2d] sm:py-20">
        <div className="mx-auto max-w-[1280px] px-5 sm:px-8">
          <p className="eyebrow">Small actions. Visible progress.</p>
          <h2 className="section-title">From a street corner to a public record.</h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              [MapPin, '01', 'Pin the problem', 'Add a photo, choose a category and mark the exact spot. Your ward is matched automatically.'],
              [Users, '02', 'Build local support', 'Neighbours can upvote an existing report or spend one of five monthly priority votes.'],
              [Radio, '03', 'Follow every update', 'See when a department acknowledges, starts work and resolves the issue. Updates reach supporters live.'],
              [Activity, '04', 'Compare the response', 'Public scorecards make response times and unresolved backlogs easy to compare.']
            ].map(([Icon, n, title, desc]) => (
              <Card key={n} className="p-5">
                <span className="flex items-center justify-between">
                  <Icon className="text-teal-600 dark:text-teal-400" size={22} />
                  <span className="text-xs font-extrabold text-slate-300 dark:text-slate-600">{n}</span>
                </span>
                <h3 className="mt-6 font-extrabold text-navy-900 dark:text-white">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-500 dark:text-slate-400">{desc}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-5 py-16 sm:px-8">
        <div className="rounded-[28px] bg-navy-900 px-6 py-10 text-center text-white sm:px-12 sm:py-14">
          <Shield className="mx-auto text-teal-300" size={30} />
          <h2 className="mt-4 text-3xl font-black tracking-tight sm:text-4xl">
            Your neighbourhood is worth a follow-up.
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-slate-300">
            Start a report, find one nearby, or see how Metro City’s departments are doing.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Button to="/report" className="bg-teal-500 hover:bg-teal-400">
              Make a report <ArrowRight size={16} />
            </Button>
            <Button to="/leaderboard" variant="secondary" className="border-white/20 bg-white/5 text-white hover:bg-white/10 dark:border-white/20 dark:bg-white/5 dark:hover:bg-white/10">
              View accountability scores
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
