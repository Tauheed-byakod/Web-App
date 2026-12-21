import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, ExternalLink, LoaderCircle, MessageSquare, Send, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { Badge, cls } from './ui';

const STARTER_PROMPTS = [
  'How do SLA response targets work?',
  'Help me describe a water leak report clearly',
  'Check status of report #1'
];

export function CivicAssistant() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [aiMeta, setAiMeta] = useState(null);
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      content: 'Hi! I’m the CivicGaps AI Assistant. Ask me about report statuses (e.g. `#1`), SLA targets, or how to describe a neighbourhood issue.',
      citedIssues: [],
      suggestedFollowUps: STARTER_PROMPTS,
      aiPowered: null
    }
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (!open || aiMeta) return;
    api('/ai/status').then(res => setAiMeta(res.ai)).catch(() => {});
  }, [open, aiMeta]);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open]);

  const sendMessage = async (textOverride) => {
    const text = (textOverride ?? input).trim();
    if (text.length < 2 || sending) return;

    const userMsg = { role: 'user', content: text };
    const history = messages
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .slice(-8)
      .map(m => ({ role: m.role, content: m.content }));

    setMessages(curr => [...curr, userMsg]);
    if (!textOverride) setInput('');
    setSending(true);

    try {
      const res = await api('/ai/chat', {
        method: 'POST',
        body: { message: text, history }
      });
      setMessages(curr => [
        ...curr,
        {
          role: 'assistant',
          content: res.reply,
          citedIssues: res.citedIssues || [],
          suggestedFollowUps: res.suggestedFollowUps || [],
          aiPowered: res.aiAvailable,
          provider: res.provider,
          model: res.model
        }
      ]);
    } catch (e) {
      setMessages(curr => [
        ...curr,
        {
          role: 'assistant',
          content: e.message || 'Unable to reach the assistant right now.',
          citedIssues: [],
          suggestedFollowUps: [],
          aiPowered: false
        }
      ]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed bottom-4 left-4 z-[1200]">
      {open && (
        <div
          role="dialog"
          aria-label="CivicGaps AI Assistant"
          className="mb-3 flex h-[min(520px,calc(100vh-120px))] w-[min(390px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#0e2032]"
        >
          <div className="flex items-center justify-between border-b border-slate-100 bg-navy-900 px-4 py-3 text-white dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-teal-500/20 text-teal-300">
                <Bot size={17} />
              </span>
              <div>
                <p className="text-sm font-extrabold leading-tight">Civic Assistant</p>
                <p className="text-[10px] text-slate-300">
                  {aiMeta
                    ? aiMeta.configured
                      ? `AI active · ${aiMeta.providerLabel} (${aiMeta.model})`
                      : `AI unavailable · ${aiMeta.providerLabel} unconfigured`
                    : 'Grounded in live Metro City records'}
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close AI Assistant"
              onClick={() => setOpen(false)}
              className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <X size={17} />
            </button>
          </div>

          <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.map((msg, idx) => (
              <div key={idx} className={cls('flex flex-col', msg.role === 'user' ? 'items-end' : 'items-start')}>
                <div className={cls(
                  'max-w-[90%] whitespace-pre-line rounded-2xl px-3.5 py-2.5 text-xs leading-5',
                  msg.role === 'user'
                    ? 'bg-teal-600 text-white'
                    : 'border border-slate-100 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-200'
                )}>
                  {msg.role === 'assistant' && msg.aiPowered !== null && (
                    <div className="mb-1.5 flex items-center gap-1.5">
                      <Badge tone={msg.aiPowered ? 'teal' : 'amber'} className="!px-2 !py-0.5 !text-[9px]">
                        {msg.aiPowered ? `AI · ${msg.provider}` : 'AI Unavailable'}
                      </Badge>
                      {msg.citedIssues?.length > 0 && (
                        <Badge tone="green" className="!px-2 !py-0.5 !text-[9px]">Verified DB</Badge>
                      )}
                    </div>
                  )}
                  {msg.content}
                </div>

                {msg.citedIssues?.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {msg.citedIssues.map(issue => (
                      <Link
                        key={issue.id}
                        to={`/issues/${issue.id}`}
                        onClick={() => setOpen(false)}
                        className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2 py-1 text-[10px] font-bold text-teal-800 hover:bg-teal-100 dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-200"
                      >
                        #{issue.id} {issue.status} <ExternalLink size={10} />
                      </Link>
                    ))}
                  </div>
                )}

                {msg.suggestedFollowUps?.length > 0 && idx === messages.length - 1 && !sending && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {msg.suggestedFollowUps.map(prompt => (
                      <button
                        type="button"
                        key={prompt}
                        onClick={() => sendMessage(prompt)}
                        className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-600 hover:border-teal-300 hover:text-teal-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {sending && (
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <LoaderCircle className="animate-spin" size={14} /> Checking verified records &amp; drafting reply…
              </div>
            )}
          </div>

          <form
            onSubmit={event => {
              event.preventDefault();
              sendMessage();
            }}
            className="flex items-center gap-2 border-t border-slate-100 p-3 dark:border-slate-800"
          >
            <input
              aria-label="Ask Civic Assistant"
              className="field-control !py-2 !text-xs"
              value={input}
              minLength={2}
              maxLength={1000}
              disabled={sending}
              onChange={event => setInput(event.target.value)}
              placeholder={user ? `Ask as ${user.name.split(' ')[0]}…` : 'Ask about issues, status #ID, or SLAs…'}
            />
            <button
              type="submit"
              aria-label="Send message"
              disabled={sending || input.trim().length < 2}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50"
            >
              <Send size={15} />
            </button>
          </form>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="flex items-center gap-2 rounded-full border border-teal-500/30 bg-teal-600 px-4 py-3 text-xs font-extrabold text-white shadow-xl shadow-teal-950/20 transition hover:bg-teal-700"
      >
        <MessageSquare size={15} />
        Civic AI
        <Sparkles size={13} className="text-teal-200" />
      </button>
    </div>
  );
}
