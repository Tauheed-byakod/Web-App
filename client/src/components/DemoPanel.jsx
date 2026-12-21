import { useState } from 'react';
import { ChevronDown, LoaderCircle, Radio, Sparkles, X } from 'lucide-react';
import { DEMO_MODE_ENABLED, api } from '../api';
import { useAuth } from '../context/AuthContext';
import { cls, nextStatuses } from './ui';

export function DemoPanel() {
  const { user, signIn, notify } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!DEMO_MODE_ENABLED) return null;

  const login = async (role) => {
    const creds = {
      citizen: ['citizen@demo.com', 'Resident'],
      official: ['official@demo.com', 'Official'],
      admin: ['admin@demo.com', 'Administrator']
    }[role];
    setBusy(true);
    try {
      await signIn({ email: creds[0], password: 'demo123' });
      notify(`Demo ${creds[1]} session is ready.`);
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const simulate = async () => {
    setBusy(true);
    try {
      if (user?.role !== 'official') {
        await signIn({ email: 'official@demo.com', password: 'demo123' });
      }
      const { issues } = await api('/official/queue');
      const issue = issues.find(item => item.reporter_name === 'Asha Rao') || issues[0];
      if (!issue) throw new Error('No open assigned reports are available to update.');
      const next = nextStatuses[issue.status]?.[0];
      if (!next) throw new Error('The demo report is already closed.');
      const body = new FormData();
      body.append('status', next);
      body.append('note', `A field crew has been assigned after resident follow-up. Status moved to ${next}.`);
      await api(`/issues/${issue.id}/status`, { method: 'PATCH', body });
      notify(`Live demo: “${issue.title}” is now ${next}.`);
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-[1200]">
      <div className={cls('demo-panel', open ? '' : 'hidden')}>
        <div className="flex items-center justify-between">
          <div>
            <p className="flex items-center gap-1.5 text-sm font-extrabold text-white">
              <Sparkles size={15} className="text-teal-300" /> Demo Mode
            </p>
            <p className="mt-1 text-[10px] text-slate-400">One-click roles · password demo123</p>
          </div>
          <button
            type="button"
            aria-label="Close demo panel"
            className="text-slate-400 hover:text-white"
            onClick={() => setOpen(false)}
          >
            <X size={17} />
          </button>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {[['citizen', 'Citizen'], ['official', 'Official'], ['admin', 'Admin']].map(([role, label]) => (
            <button
              type="button"
              disabled={busy}
              key={role}
              onClick={() => login(role)}
              className={cls(
                'rounded-lg border px-2 py-2 text-[11px] font-bold transition',
                user?.role === role
                  ? 'border-teal-500 bg-teal-500/20 text-teal-100'
                  : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={simulate}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-teal-500 px-3 py-2.5 text-xs font-extrabold text-white hover:bg-teal-400 disabled:opacity-60"
        >
          {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Radio size={14} />}
          Simulate live status update
        </button>
        <p className="mt-2 text-center text-[9px] text-slate-400">
          Open a resident window to see the instant notification.
        </p>
      </div>
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        className="ml-auto flex items-center gap-2 rounded-full border border-white/10 bg-navy-900 px-4 py-3 text-xs font-extrabold text-white shadow-xl shadow-navy-950/25 transition hover:bg-navy-800"
      >
        <Sparkles size={15} className="text-teal-300" /> Demo Mode{' '}
        <ChevronDown size={14} className={open ? 'rotate-180 transition-transform' : 'transition-transform'} />
      </button>
    </div>
  );
}
