import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Bot, LoaderCircle, MapPin, Send, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../api';
import { LocationMap } from '../components/MapPicker';
import { Badge, Button, Card, Field, PageTitle, categories } from '../components/ui';
import { useAuth } from '../context/AuthContext';

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function closestWard(wards, lat, lng) {
  if (!wards.length) return 'Metro City';
  return wards.reduce(
    (best, ward) => (lat - ward.latitude) ** 2 + (lng - ward.longitude) ** 2 < (lat - best.latitude) ** 2 + (lng - best.longitude) ** 2 ? ward : best
  ).name;
}

export function ReportPage() {
  const { notify } = useAuth();
  const navigate = useNavigate();
  const [meta, setMeta] = useState({ wards: [] });
  const [form, setForm] = useState({
    title: '',
    description: '',
    category: 'Pothole',
    latitude: 12.9716,
    longitude: 77.5946
  });
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState('');
  const [nearby, setNearby] = useState([]);
  const [semanticMatches, setSemanticMatches] = useState({ mode: 'none', matches: [] });
  const [submitting, setSubmitting] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const [analysis, setAnalysis] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);

  useEffect(() => {
    api('/meta').then(setMeta).catch(e => setError(e.message));
  }, []);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  useEffect(() => {
    let active = true;
    api(`/issues/nearby?latitude=${form.latitude}&longitude=${form.longitude}&category=${encodeURIComponent(form.category)}`)
      .then(result => {
        if (active) setNearby(result.issues);
      })
      .catch(() => {
        if (active) setNearby([]);
      });
    return () => { active = false; };
  }, [form.latitude, form.longitude, form.category]);

  // Semantic duplicate check (debounced as citizen types a complaint)
  useEffect(() => {
    const text = `${form.title} ${form.description}`.trim();
    if (text.length < 18) {
      setSemanticMatches({ mode: 'none', matches: [] });
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      api('/issues/similar', {
        method: 'POST',
        body: {
          title: form.title,
          description: form.description,
          category: form.category,
          latitude: form.latitude,
          longitude: form.longitude
        }
      })
        .then(res => {
          if (active) setSemanticMatches(res);
        })
        .catch(() => {});
    }, 650);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [form.title, form.description, form.category, form.latitude, form.longitude]);

  const pickLocation = ([latitude, longitude]) => setForm(current => ({ ...current, latitude, longitude }));

  const locate = () => {
    if (!navigator.geolocation) {
      notify('This browser does not support location. Click the map to place your pin.', 'error');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      position => {
        pickLocation([position.coords.latitude, position.coords.longitude]);
        setLocating(false);
        notify('Location updated from your device.');
      },
      () => {
        setLocating(false);
        notify('Location access was denied. Click the map to place your pin.', 'error');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handlePhotoChange = (event) => {
    const file = event.target.files?.[0];
    setError('');
    if (!file) {
      setPhoto(null);
      setPreview('');
      setAnalysis(null);
      return;
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setError('Please choose a JPEG, PNG, or WebP image.');
      event.target.value = '';
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError('Images must be 5 MB or smaller.');
      event.target.value = '';
      return;
    }
    setPhoto(file);
    setPreview(URL.createObjectURL(file));
    setAnalysis(null);
  };

  const clearPhoto = () => {
    setPhoto(null);
    setPreview('');
    setAnalysis(null);
  };

  const analyze = async () => {
    setError('');
    const body = new FormData();
    body.append('description', form.description);
    body.append('latitude', String(form.latitude));
    body.append('longitude', String(form.longitude));
    if (photo) body.append('photo', photo);
    setAnalyzing(true);
    try {
      const result = await api('/issues/analyze', { method: 'POST', body });
      setAnalysis(result.analysis);
      setForm(current => ({
        ...current,
        title: result.analysis.title,
        description: result.analysis.description,
        category: result.analysis.category
      }));
    } catch (e) {
      setError(e.message);
    } finally {
      setAnalyzing(false);
    }
  };

  const submit = async event => {
    event.preventDefault();
    setError('');
    const body = new FormData();
    Object.entries(form).forEach(([key, value]) => body.append(key, String(value)));
    if (photo) body.append('photo', photo);

    if (analysis?.aiAvailable) {
      body.append('aiStatus', 'completed');
      if (analysis.summary) body.append('aiSummary', analysis.summary);
      if (analysis.severity) body.append('aiSeverity', analysis.severity);
      if (analysis.priority) body.append('aiPriority', analysis.priority);
      if (analysis.recommendedAction) body.append('aiRecommendedAction', analysis.recommendedAction);
      if (analysis.reasoning) body.append('aiReasoning', analysis.reasoning);
      if (analysis.confidence != null) body.append('aiConfidence', String(analysis.confidence));
      if (analysis.provider) body.append('aiProvider', analysis.provider);
      if (analysis.model) body.append('aiModel', analysis.model);
    }

    setSubmitting(true);
    try {
      const result = await api('/issues', { method: 'POST', body });
      notify('Your report is on the public map. Thanks for speaking up.');
      navigate(`/issues/${result.issue.id}`);
    } catch (e) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const combinedSimilar = (() => {
    const map = new Map();
    for (const item of analysis?.similarIssues || []) map.set(item.id, item);
    for (const item of semanticMatches.matches || []) {
      if (!map.has(item.id)) map.set(item.id, item);
    }
    for (const item of nearby || []) {
      if (!map.has(item.id)) map.set(item.id, { ...item, matchType: 'proximity' });
    }
    return [...map.values()].slice(0, 4);
  })();

  return (
    <div className="mx-auto max-w-[1120px] px-4 py-8 sm:px-7">
      <PageTitle
        eyebrow="Make a public report"
        title="What needs fixing?"
        description="Give the city enough detail to act. Your report, its timeline and its outcome will be public."
      />
      <form onSubmit={submit} className="grid items-start gap-5 lg:grid-cols-[1.05fr_.95fr]">
        <Card className="p-5 sm:p-7">
          {error && (
            <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
              {error}
            </div>
          )}

          <Field label="Short, specific title" hint={`${form.title.length}/120 characters (minimum 5)`}>
            <input
              className="field-control"
              required
              minLength="5"
              maxLength="120"
              disabled={analyzing}
              value={form.title}
              onChange={event => setForm({ ...form, title: event.target.value })}
              placeholder="e.g. Deep pothole beside Central Ward bus stop"
            />
          </Field>

          <Field label="Issue category">
            <select
              className="field-control"
              disabled={analyzing}
              value={form.category}
              onChange={event => setForm({ ...form, category: event.target.value })}
            >
              {categories.map(category => <option key={category} value={category}>{category}</option>)}
            </select>
          </Field>

          <Field label="What is happening?" hint={`${form.description.length}/2000 characters (minimum 15)`}>
            <textarea
              className="field-control min-h-32 resize-y"
              required
              minLength="15"
              maxLength="2000"
              disabled={analyzing}
              value={form.description}
              onChange={event => setForm({ ...form, description: event.target.value })}
              placeholder="Describe what you see, who is affected, and any useful nearby landmark."
            />
          </Field>

          <Field label="Add a photo (optional)" hint="JPEG, PNG, or WebP up to 5 MB.">
            <input
              key={preview || 'empty-photo'}
              className="field-control file:mr-3 file:rounded-lg file:border-0 file:bg-teal-50 file:px-3 file:py-2 file:text-xs file:font-bold file:text-teal-800 dark:file:bg-teal-950/60 dark:file:text-teal-300"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={analyzing}
              onChange={handlePhotoChange}
            />
            {preview && (
              <div className="relative mt-3 inline-block">
                <img src={preview} alt="Preview of the selected issue" className="max-h-48 rounded-xl object-cover" />
                <button
                  type="button"
                  onClick={clearPhoto}
                  aria-label="Remove selected photo"
                  className="absolute right-2 top-2 rounded-lg bg-navy-900/80 p-1.5 text-white hover:bg-navy-900"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )}
          </Field>

          <div className="mb-5">
            <Button
              type="button"
              variant="secondary"
              onClick={analyze}
              disabled={analyzing || (!form.description.trim() && !photo)}
            >
              {analyzing ? <LoaderCircle className="animate-spin" size={16} /> : <Sparkles size={15} />}
              {analyzing ? 'Running AI triage…' : 'AI Analyse Issue'}
            </Button>
            {analyzing && <p role="status" className="mt-2 text-xs text-slate-500">Analyzing complaint text, photo, ward context, and similar reports…</p>}
          </div>

          {analysis && (
            <div className="mb-5 rounded-xl border border-teal-200 bg-teal-50/70 p-4 text-sm dark:border-teal-900/60 dark:bg-teal-950/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 font-extrabold text-teal-950 dark:text-teal-100">
                  <Bot size={16} /> {analysis.aiAvailable ? 'AI Triage Analysis' : 'Fallback Analysis (AI Unavailable)'}
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={analysis.aiAvailable ? 'teal' : 'amber'}>
                    {analysis.aiAvailable
                      ? `AVAILABLE · ${analysis.provider?.toUpperCase()} (${analysis.model})`
                      : `FALLBACK · ${analysis.errorCode || 'UNAVAILABLE'}`}
                  </Badge>
                  {analysis.confidence != null && (
                    <Badge tone="green">{Math.round(analysis.confidence * 100)}% confidence</Badge>
                  )}
                </div>
              </div>

              {analysis.summary && (
                <p className="mt-3 rounded-lg bg-white/70 p-2.5 text-xs font-medium leading-5 text-slate-700 dark:bg-slate-900/50 dark:text-slate-200">
                  {analysis.summary}
                </p>
              )}

              <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                <div>
                  <dt className="font-bold text-slate-500 dark:text-slate-400">Detected category</dt>
                  <dd className="mt-0.5 font-semibold">{analysis.category}</dd>
                </div>
                <div>
                  <dt className="font-bold text-slate-500 dark:text-slate-400">Severity &amp; priority</dt>
                  <dd className="mt-0.5 font-semibold">{analysis.severity} · {analysis.priority}</dd>
                </div>
                <div>
                  <dt className="font-bold text-slate-500 dark:text-slate-400">Suggested department</dt>
                  <dd className="mt-0.5 font-semibold">{analysis.suggestedDepartment || 'Not available in catalog'}</dd>
                </div>
                {analysis.extractedLocation && (
                  <div>
                    <dt className="font-bold text-slate-500 dark:text-slate-400">Extracted landmark</dt>
                    <dd className="mt-0.5 font-semibold">{analysis.extractedLocation}</dd>
                  </div>
                )}
              </dl>

              {analysis.recommendedAction && (
                <div className="mt-3 text-xs">
                  <p className="font-bold text-slate-600 dark:text-slate-300">Recommended municipal action (AI suggestion)</p>
                  <p className="mt-0.5 leading-5 text-slate-600 dark:text-slate-300">{analysis.recommendedAction}</p>
                </div>
              )}

              <div className="mt-3 text-xs">
                <p className="font-bold text-slate-600 dark:text-slate-300">Reasoning</p>
                <p className="mt-0.5 leading-5 text-slate-600 dark:text-slate-300">{analysis.reasoning}</p>
              </div>

              {analysis.warning && (
                <p className="mt-3 rounded-lg bg-amber-100/70 p-2.5 text-xs leading-5 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
                  {analysis.warning}
                </p>
              )}
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Posting earns <b className="text-teal-700 dark:text-teal-300">10 citizen points</b>.
            </p>
            <Button type="submit" disabled={submitting || analyzing}>
              {submitting ? <LoaderCircle className="animate-spin" size={16} /> : <Send size={15} />}
              {submitting ? 'Submitting…' : 'Submit report'}
            </Button>
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 p-4">
              <div>
                <h2 className="font-extrabold">Mark the location</h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Click the map or use your current location.</p>
              </div>
              <Button variant="secondary" className="px-3 py-2 text-xs" type="button" onClick={locate} disabled={locating}>
                {locating ? <LoaderCircle className="animate-spin" size={14} /> : <MapPin size={14} />}
                {locating ? 'Locating…' : 'Use my location'}
              </Button>
            </div>
            <div className="h-[340px]">
              <LocationMap value={[form.latitude, form.longitude]} onPick={pickLocation} height="100%" />
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs dark:border-slate-800">
              <span className="text-slate-500 dark:text-slate-400">
                {form.latitude.toFixed(5)}, {form.longitude.toFixed(5)}
              </span>
              <Badge tone="teal">
                {meta.wards?.length ? `${closestWard(meta.wards, form.latitude, form.longitude)} · auto-assigned` : 'Ward assigned on submit'}
              </Badge>
            </div>
          </Card>

          {combinedSimilar.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/50 dark:bg-amber-900/10">
              <div className="flex gap-3">
                <Sparkles size={18} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-300" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-amber-950 dark:text-amber-100">
                      Similar open reports detected
                    </h3>
                    <Badge tone={semanticMatches.mode === 'embedding' ? 'teal' : 'amber'}>
                      {semanticMatches.mode === 'embedding' ? 'Semantic AI Match' : 'Proximity Check'}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-amber-900/80 dark:text-amber-200/80">
                    Supporting an existing report helps officials prioritize faster without creating duplicate tickets.
                  </p>
                  <div className="mt-3 space-y-2">
                    {combinedSimilar.map(issue => (
                      <Link
                        key={issue.id}
                        to={`/issues/${issue.id}`}
                        className="flex items-center justify-between gap-2 rounded-xl bg-white/75 p-3 text-xs font-bold text-slate-800 hover:bg-white dark:bg-slate-900/50 dark:text-slate-200 dark:hover:bg-slate-900"
                      >
                        <span className="truncate">{issue.title}</span>
                        <span className="flex shrink-0 items-center gap-1.5 text-amber-800 dark:text-amber-300">
                          {issue.similarityPercent != null && (
                            <Badge tone="teal" className="!px-1.5 !py-0.5 !text-[10px]">{issue.similarityPercent}%</Badge>
                          )}
                          {issue.distanceMeters != null && `${issue.distanceMeters} m`}
                          <ArrowRight className="inline" size={12} />
                        </span>
                      </Link>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          <p className="px-1 text-[11px] leading-5 text-slate-400">
            Public reports show on the Metro City map with your chosen location. Please avoid including private information in photos or descriptions.
          </p>
        </div>
      </form>
    </div>
  );
}
