import { Link } from 'react-router-dom';
import { Flag, MapPin, MessageCircle, ThumbsUp, Vote } from 'lucide-react';
import { Badge, SlaBadge, StatusBadge, categoryIcon, cls, formatDate } from './ui';

export function IssueCard({ issue, compact = false }) {
  const Icon = categoryIcon[issue.category] || Flag;
  return (
    <Link
      to={`/issues/${issue.id}`}
      className="group flex gap-4 rounded-2xl border border-slate-200 bg-white p-4 transition hover:-translate-y-0.5 hover:border-teal-200 hover:shadow-card dark:border-slate-800 dark:bg-[#102235] dark:hover:border-teal-800"
    >
      <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300">
        <Icon size={19} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={issue.status} />
          <span className="text-[11px] font-semibold text-slate-400">{issue.category}</span>
          {issue.slaState && <SlaBadge state={issue.slaState} />}
          {!compact && issue.ai_priority && <Badge tone="amber">{issue.ai_priority}</Badge>}
        </div>
        <h3 className={cls(
          'mt-2 truncate font-extrabold text-navy-900 group-hover:text-teal-700 dark:text-white dark:group-hover:text-teal-300',
          compact && 'text-sm'
        )}>
          {issue.title}
        </h3>
        {!compact && (
          <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500 dark:text-slate-400">
            {issue.description}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-semibold text-slate-400">
          <span className="inline-flex items-center gap-1">
            <MapPin size={11} />{issue.ward_name || 'Metro City'}
          </span>
          <span>{formatDate(issue.created_at)}</span>
          <span className="inline-flex items-center gap-1">
            <ThumbsUp size={11} />{issue.upvotes || 0}
          </span>
          <span className="inline-flex items-center gap-1">
            <Vote size={11} />{issue.month_votes || 0}
          </span>
          {issue.comment_count > 0 && (
            <span className="inline-flex items-center gap-1">
              <MessageCircle size={11} />{issue.comment_count}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
