import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Bot, Check, CheckCircle2, ChevronRight, Clock3, LoaderCircle, MapPin, MessageCircle, Radio, Send, Sparkles, ThumbsUp, Vote
} from 'lucide-react';
import { api, imageUrl } from '../api';
import { LocationMap } from '../components/MapPicker';
import {
  Avatar, Badge, Button, Card, ErrorState, Loading, SlaBadge, StatusBadge,
  cls, formatDate, formatDateTime, formatHours, parseDate, useResource
} from '../components/ui';
import { useAuth } from '../context/AuthContext';

export function IssuePage() {
  const { id } = useParams();
  const { user, notify } = useAuth();
  const { data, loading, error, refresh } = useResource(`/issues/${id}`, [id]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [commentBusy, setCommentBusy] = useState(false);
  const [enrichBusy, setEnrichBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  const action = async (kind) => {
    if (!user) {
      notify('Sign in to support or vote for a report.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api(`/issues/${id}/${kind}`, { method: 'POST' });
      notify(kind === 'upvote' ? 'You supported this report.' : 'Your monthly priority vote is counted.');
      refresh();
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const addComment = async (event) => {
    event.preventDefault();
    if (!body.trim()) return;
    setCommentBusy(true);
    try {
      await api(`/issues/${id}/comments`, { method: 'POST', body: { body } });
      setBody('');
      refresh();
      notify('Comment added to the public conversation.');
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setCommentBusy(false);
    }
  };

  const runAiEnrichment = async () => {
    setEnrichBusy(true);
    try {
      const res = await api(`/issues/${id}/enrich`, { method: 'POST' });
      if (res.analysis?.aiAvailable) {
        notify('AI triage summary generated and saved.');
        refresh();
      } else {
        notify(res.analysis?.warning || 'AI provider is unavailable.', 'error');
      }
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setEnrichBusy(false);
    }
  };

  if (loading) return <div className="mx-auto max-w-6xl px-5 py-10"><Loading /></div>;
  if (error) return <div className="mx-auto max-w-6xl px-5 py-10"><ErrorState message={error} retry={refresh} /></div>;

  const { issue, events, comments } = data;
  const createdTime = parseDate(issue.created_at)?.getTime() || now;
  const age = Math.max(0, (now - createdTime) / 3600000);
  const isClosed = ['Resolved', 'Rejected'].includes(issue.status);
  const isCitizen = user?.role === 'citizen';
  const canEnrich = user && ['official', 'admin'].includes(user.role);

  return (
    <div className="mx-auto max-w-[1180px] px-4 py-8 sm:px-7">
      <Link to="/explore" className="mb-5 inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-teal-700 dark:text-slate-400 dark:hover:text-teal-300">
        <ChevronRight className="rotate-180" size={14} /> Back to explore
      </Link>

      <div className="grid gap-5 lg:grid-cols-[1fr_350px]">
        <div className="min-w-0">
          <Card className="overflow-hidden">
            {issue.photo_path ? (
              <img src={imageUrl(issue.photo_path)} alt={`Resident photo of ${issue.title}`} className="h-64 w-full object-cover sm:h-80" />
            ) : (
              <div className="grid h-48 place-items-center bg-gradient-to-br from-teal-50 to-slate-100 text-teal-700 dark:from-teal-950/30 dark:to-slate-900 dark:text-teal-300">
                <MapPin size={34} />
                <span className="-mt-10 text-xs font-bold">Community report · Metro City</span>
              </div>
            )}

            <div className="p-5 sm:p-7">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={issue.status} />
                <Badge tone="teal">{issue.category}</Badge>
                <SlaBadge state={issue.slaState} />
                {issue.ai_priority && <Badge tone="amber">{issue.ai_priority}</Badge>}
              </div>
              <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-navy-900 dark:text-white sm:text-4xl">
                {issue.title}
              </h1>
              <p className="mt-4 whitespace-pre-line text-sm leading-7 text-slate-600 dark:text-slate-300">
                {issue.description}
              </p>

              <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-2">
                  <Avatar name={issue.reporter_name} /> {issue.reporter_name}
                </span>
                <span className="inline-flex items-center gap-1">
                  <MapPin size={14} />{issue.ward_name || 'Metro City'}
                </span>
                <span>{formatDate(issue.created_at)}</span>
                <span>{issue.department_name || 'Unassigned'}</span>
              </div>

              <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  [Clock3, 'Time since report', formatHours(age)],
                  [Radio, 'First response', formatHours(issue.acknowledgeHours)],
                  [CheckCircle2, 'Time to resolve', formatHours(issue.resolveHours)],
                  [ThumbsUp, 'Community support', issue.upvotes || 0]
                ].map(([Icon, label, value]) => (
                  <div key={label} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/70">
                    <Icon size={15} className="text-teal-700 dark:text-teal-300" />
                    <p className="mt-2 font-extrabold text-navy-900 dark:text-white">{value}</p>
                    <p className="text-[10px] font-semibold text-slate-400">{label}</p>
                  </div>
                ))}
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2">
                <Button
                  onClick={() => action('upvote')}
                  disabled={busy || issue.viewerUpvoted || isClosed || (user && !isCitizen)}
                >
                  <ThumbsUp size={15} /> {issue.viewerUpvoted ? `Supported · ${issue.upvotes || 0}` : `Upvote · ${issue.upvotes || 0}`}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => action('vote')}
                  disabled={busy || issue.viewerVoted || isClosed || (user && !isCitizen)}
                >
                  <Vote size={15} /> {issue.viewerVoted ? `Voted · ${issue.month_votes || 0}` : `Vote priority · ${issue.month_votes || 0}`}
                </Button>
                <Badge className="self-center text-xs">
                  {!user ? 'Sign in as a citizen to vote' : !isCitizen ? 'Citizen-only voting' : '5 votes each month'}
                </Badge>
              </div>
            </div>
          </Card>

          {issue.ai_status === 'completed' ? (
            <Card className="mt-5 border-teal-200/80 bg-teal-50/40 p-5 dark:border-teal-900/50 dark:bg-teal-950/15 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base font-extrabold text-teal-950 dark:text-teal-100">
                  <Bot size={18} className="text-teal-700 dark:text-teal-300" /> AI Triage Summary &amp; Recommendation
                </h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="teal">AI-generated suggestion</Badge>
                  {issue.ai_provider && (
                    <Badge tone="neutral">{issue.ai_provider.toUpperCase()} · {issue.ai_model}</Badge>
                  )}
                  {issue.ai_confidence != null && (
                    <Badge tone="green">{Math.round(issue.ai_confidence * 100)}% confidence</Badge>
                  )}
                </div>
              </div>
              {issue.ai_summary && (
                <p className="mt-3 text-sm leading-6 text-slate-700 dark:text-slate-200">{issue.ai_summary}</p>
              )}
              <div className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
                <div className="rounded-xl bg-white/80 p-3 dark:bg-slate-900/50">
                  <p className="font-bold text-slate-500">Recommended action</p>
                  <p className="mt-1 leading-5 text-slate-700 dark:text-slate-200">{issue.ai_recommended_action}</p>
                </div>
                <div className="rounded-xl bg-white/80 p-3 dark:bg-slate-900/50">
                  <p className="font-bold text-slate-500">Severity ({issue.ai_severity}) &amp; reasoning</p>
                  <p className="mt-1 leading-5 text-slate-700 dark:text-slate-200">{issue.ai_reasoning}</p>
                </div>
              </div>
              <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
                AI analysis assists triage only; verified official status updates appear in the Public response timeline below.
              </p>
            </Card>
          ) : canEnrich ? (
            <Card className="mt-5 flex flex-wrap items-center justify-between gap-3 p-5">
              <div>
                <p className="text-sm font-extrabold">AI triage summary not yet generated</p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Run AI triage to summarize urgency and recommended field action.</p>
              </div>
              <Button variant="secondary" onClick={runAiEnrichment} disabled={enrichBusy}>
                {enrichBusy ? <LoaderCircle className="animate-spin" size={15} /> : <Sparkles size={15} />}
                {enrichBusy ? 'Analyzing…' : 'Analyze with AI'}
              </Button>
            </Card>
          ) : null}

          <Card className="mt-5 p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-extrabold">Public response timeline</h2>
              <Badge tone="green">Verified Official Record</Badge>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Every status change and departmental note stays attached to this report.
            </p>
            <div className="mt-6 space-y-0">
              {events.map((event, index) => (
                <div key={event.id} className="relative flex gap-4 pb-6 last:pb-0">
                  <span className={cls('timeline-line', index === events.length - 1 && 'last')} />
                  <span className={cls(
                    'relative z-10 mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ring-4 ring-white dark:ring-[#102235]',
                    event.new_status === 'Resolved' ? 'bg-teal-100 text-teal-700 dark:bg-teal-900/60 dark:text-teal-300'
                      : event.new_status === 'In Progress' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300'
                        : event.new_status === 'Acknowledged' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  )}>
                    <Check size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold">{event.new_status}</p>
                      <time className="text-[11px] text-slate-400">{formatDateTime(event.created_at)}</time>
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {event.note || `Updated by ${event.actor_name || 'Metro City'}`}
                    </p>
                    {event.actor_name && (
                      <p className="mt-1 text-[10px] font-semibold text-slate-400">{event.actor_name}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="mt-5 p-5 sm:p-7">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-extrabold">Neighbourhood conversation</h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {comments.length} {comments.length === 1 ? 'public comment' : 'public comments'}
                </p>
              </div>
              <MessageCircle className="text-teal-700 dark:text-teal-300" size={20} />
            </div>
            <div className="mt-5 space-y-4">
              {comments.length ? (
                comments.map(comment => (
                  <div key={comment.id} className="flex gap-3">
                    <Avatar name={comment.user_name} />
                    <div className="flex-1 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/70">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <b className="text-xs">{comment.user_name}</b>
                          {comment.role !== 'citizen' && (
                            <Badge tone="teal" className="!px-2 !py-0.5 !text-[9px] uppercase">{comment.role}</Badge>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400">
                          {formatDate(comment.created_at, { month: 'short', day: 'numeric' })}
                        </span>
                      </div>
                      <p className="mt-1 text-sm leading-6 text-slate-600 dark:text-slate-300">{comment.body}</p>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No comments yet. Add local context or thank a neighbour for reporting.
                </p>
              )}
            </div>
            {user ? (
              <form onSubmit={addComment} className="mt-5 flex gap-2">
                <input
                  className="field-control"
                  aria-label="Write a comment"
                  required
                  minLength="2"
                  maxLength="1000"
                  disabled={commentBusy}
                  value={body}
                  onChange={event => setBody(event.target.value)}
                  placeholder="Add a constructive public comment"
                />
                <Button type="submit" disabled={commentBusy || body.trim().length < 2} className="shrink-0 px-3">
                  {commentBusy ? <LoaderCircle className="animate-spin" size={15} /> : <Send size={15} />}
                </Button>
              </form>
            ) : (
              <p className="mt-5 text-xs text-slate-500 dark:text-slate-400">
                <Link to="/login" className="font-bold text-teal-700 hover:underline dark:text-teal-300">Sign in</Link> to join the conversation.
              </p>
            )}
          </Card>
        </div>

        <aside className="space-y-4">
          <Card className="overflow-hidden">
            <div className="h-64">
              <LocationMap value={[issue.latitude, issue.longitude]} interactive={false} height="100%" zoom={15} />
            </div>
            <div className="p-4">
              <h3 className="font-extrabold">Reported location</h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {issue.ward_name || 'Metro City'} · {issue.latitude.toFixed(4)}, {issue.longitude.toFixed(4)}
              </p>
            </div>
          </Card>

          <Card className="p-5">
            <h3 className="font-extrabold">Service commitment</h3>
            <p className="mt-2 text-sm leading-6 text-slate-500 dark:text-slate-400">
              {issue.category} issues have a target of{' '}
              <b className="text-slate-700 dark:text-slate-200">{issue.slaHours} hours</b>.
              Time is measured from the first report to resolution.
            </p>
            <div className="mt-4 flex items-center justify-between rounded-xl bg-slate-50 p-3 dark:bg-slate-800/70">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Assigned team</span>
              <span className="text-xs font-extrabold">{issue.department_name || 'Needs assignment'}</span>
            </div>
            {issue.after_photo_path && (
              <div className="mt-4">
                <p className="mb-2 text-xs font-bold">Resolution photo</p>
                <img
                  src={imageUrl(issue.after_photo_path)}
                  alt="After photo submitted by the city official"
                  className="max-h-56 w-full rounded-xl object-cover"
                />
              </div>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
