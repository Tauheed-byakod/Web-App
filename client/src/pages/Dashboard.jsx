import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowRight, CheckCircle2, Clock3, Flag, LoaderCircle, Plus, Search, Vote } from 'lucide-react';
import { api } from '../api';
import { IssueCard } from '../components/IssueCard';
import {
  Badge, Button, Card, Empty, ErrorState, Loading, PageTitle, SlaBadge, StatCard, StatusBadge,
  categories, formatDate, nextStatuses, statuses, useResource
} from '../components/ui';
import { useAuth } from '../context/AuthContext';

export function Dashboard() {
  const { user } = useAuth();
  if (user?.role === 'citizen') return <CitizenDashboard />;
  return <OfficialDashboard admin={user?.role === 'admin'} />;
}

function CitizenDashboard() {
  const reports = useResource('/issues?mine=true&limit=200');
  const priorities = useResource('/priorities');

  return (
    <div className="mx-auto max-w-[1180px] px-4 py-8 sm:px-7">
      <PageTitle
        eyebrow="Resident dashboard"
        title="Your neighbourhood, at a glance"
        description="Keep up with the reports you’ve made and the issues your community is prioritizing."
        action={<Button to="/report"><Plus size={15} /> Report issue</Button>}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard icon={Flag} label="Your reports" value={reports.data?.issues?.length ?? '—'} />
        <StatCard icon={CheckCircle2} label="Resolved" value={reports.data?.issues?.filter(i => i.status === 'Resolved').length ?? '—'} accent="blue" />
        <StatCard icon={Vote} label="Top priority this month" value={priorities.data?.issues?.[0]?.month_votes ?? '—'} accent="amber" />
      </div>
      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-extrabold">Latest reports</h2>
            <Link to="/my-reports" className="text-xs font-bold text-teal-700 hover:underline dark:text-teal-300">
              All reports <ArrowRight className="inline" size={13} />
            </Link>
          </div>
          {reports.loading ? <Loading /> : reports.error ? <ErrorState message={reports.error} retry={reports.refresh} /> : reports.data.issues.length ? (
            <div className="space-y-2">
              {reports.data.issues.slice(0, 3).map(issue => <IssueCard key={issue.id} issue={issue} compact />)}
            </div>
          ) : (
            <Empty icon={Flag} title="No reports yet" detail="Be the first to flag an issue in your area." action={<Button to="/report">Make a report</Button>} />
          )}
        </Card>
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-extrabold">Citizen priority queue</h2>
            <Link to="/priorities" className="text-xs font-bold text-teal-700 hover:underline dark:text-teal-300">
              Vote now <ArrowRight className="inline" size={13} />
            </Link>
          </div>
          {priorities.loading ? <Loading /> : priorities.error ? <ErrorState message={priorities.error} retry={priorities.refresh} /> : (
            <div className="space-y-3">
              {(priorities.data.issues || []).slice(0, 4).map((issue, index) => (
                <Link
                  key={issue.id}
                  to={`/issues/${issue.id}`}
                  className="flex items-center gap-3 rounded-xl bg-slate-50 p-3 hover:bg-teal-50 dark:bg-slate-800/70 dark:hover:bg-slate-800"
                >
                  <span className="font-black text-teal-700 dark:text-teal-300">#{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-bold">{issue.title}</span>
                  <Badge tone="teal"><Vote size={11} />{issue.month_votes}</Badge>
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function OfficialDashboard({ admin }) {
  const { notify } = useAuth();
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [meta, setMeta] = useState({ departments: [], wards: [] });
  const [notes, setNotes] = useState({});
  const [status, setStatus] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [departmentId, setDepartmentId] = useState('');
  const [statusFilter, setStatusFilter] = useState('open');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    const query = new URLSearchParams();
    if (admin && departmentId) query.set('departmentId', departmentId);
    if (statusFilter !== 'open') query.set('status', statusFilter);
    if (categoryFilter) query.set('category', categoryFilter);
    if (debouncedSearch) query.set('q', debouncedSearch);

    try {
      const [data, metadata] = await Promise.all([
        api(`/official/queue${query.toString() ? `?${query}` : ''}`),
        api('/meta')
      ]);
      setIssues(data.issues);
      setMeta(metadata);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [admin, departmentId, statusFilter, categoryFilter, debouncedSearch]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const counts = useMemo(() => ({
    open: issues.filter(i => !['Resolved', 'Rejected'].includes(i.status)).length,
    overdue: issues.filter(i => i.slaState === 'overdue').length,
    votes: issues.reduce((sum, item) => sum + (item.month_votes || 0), 0)
  }), [issues]);

  const update = async (event, issue) => {
    event.preventDefault();
    const formEl = event.currentTarget;
    const allowedNext = nextStatuses[issue.status] || [];
    const next = status[issue.id] || allowedNext[0];
    if (!next) return;

    const body = new FormData();
    body.append('status', next);
    body.append('note', notes[issue.id] || 'Department review completed and next steps recorded.');
    const photo = formEl.querySelector('input[type=file]')?.files?.[0];
    if (photo) body.append('afterPhoto', photo);

    setBusyId(issue.id);
    try {
      await api(`/issues/${issue.id}/status`, { method: 'PATCH', body });
      formEl.reset();
      setStatus(current => {
        const copy = { ...current };
        delete copy[issue.id];
        return copy;
      });
      setNotes(current => ({ ...current, [issue.id]: '' }));
      notify(`Report moved to ${next}. Followers have been notified.`);
      refresh();
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1320px] px-4 py-8 sm:px-7">
      <PageTitle
        eyebrow={admin ? 'City administration' : 'Department workspace'}
        title={admin ? 'Citywide operations' : 'Your service queue'}
        description={admin ? 'Review reports across Metro City, compare department workloads and reassign issues.' : 'Citizen priorities and overdue service requests, together in one working queue.'}
        action={admin && (
          <select
            aria-label="Filter by department"
            className="field-control !w-auto"
            value={departmentId}
            onChange={event => setDepartmentId(event.target.value)}
          >
            <option value="">All departments</option>
            {meta.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard icon={Activity} label="Open assigned reports" value={counts.open} accent="blue" />
        <StatCard icon={Clock3} label="Overdue against SLA" value={counts.overdue} accent="red" />
        <StatCard icon={Vote} label="Community priority votes" value={counts.votes} accent="amber" />
      </div>

      {admin && <AdminCatalog meta={meta} refresh={refresh} notify={notify} />}

      <Card className="mt-6 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5 dark:border-slate-800">
          <div>
            <h2 className="font-extrabold">{admin ? 'Citywide issue queue' : 'Citizen Priority Queue'}</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {admin ? 'All departments, ranked by monthly community votes.' : 'Sorted by monthly priority votes, then by report age.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="search-field">
              <Search size={14} />
              <input
                aria-label="Search queue"
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder="Search title or details"
              />
            </label>
            <select
              aria-label="Filter queue by status"
              className="field-control !w-auto !py-2 !text-xs"
              value={statusFilter}
              onChange={event => setStatusFilter(event.target.value)}
            >
              <option value="open">Open queue</option>
              <option value="all">All statuses</option>
              {statuses.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            <select
              aria-label="Filter queue by category"
              className="field-control !w-auto !py-2 !text-xs"
              value={categoryFilter}
              onChange={event => setCategoryFilter(event.target.value)}
            >
              <option value="">All categories</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <Button variant="secondary" onClick={refresh}>
              <Activity size={15} /> Refresh
            </Button>
          </div>
        </div>

        {error ? (
          <div className="p-5"><ErrorState message={error} retry={refresh} /></div>
        ) : loading ? (
          <div className="p-5"><Loading /></div>
        ) : issues.length ? (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {issues.map(issue => {
              const allowedNext = nextStatuses[issue.status] || [];
              const isClosed = allowedNext.length === 0;
              return (
                <div key={issue.id} className="grid gap-4 p-5 xl:grid-cols-[1fr_290px]">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={issue.status} />
                      <Badge tone="teal">{issue.category}</Badge>
                      <SlaBadge state={issue.slaState} />
                    </div>
                    <Link to={`/issues/${issue.id}`} className="mt-2 block font-extrabold hover:text-teal-700 dark:hover:text-teal-300">
                      {issue.title}
                    </Link>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">{issue.description}</p>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px] font-semibold text-slate-400">
                      <span>{issue.ward_name}</span>
                      <span>{issue.reporter_name}</span>
                      <span>{formatDate(issue.created_at)}</span>
                      <span>{issue.month_votes} priority votes</span>
                      <span>{issue.department_name || 'Unassigned'}</span>
                    </div>
                    {admin && (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <label className="text-xs font-semibold text-slate-500 dark:text-slate-400" htmlFor={`assign-${issue.id}`}>
                          Assign department:
                        </label>
                        <select
                          id={`assign-${issue.id}`}
                          className="field-control !w-auto !py-1.5 !text-xs"
                          value={issue.department_id || ''}
                          onChange={async event => {
                            try {
                              await api(`/admin/issues/${issue.id}/assign`, {
                                method: 'PATCH',
                                body: { departmentId: Number(event.target.value) }
                              });
                              notify('Issue reassigned.');
                              refresh();
                            } catch (e) {
                              notify(e.message, 'error');
                            }
                          }}
                        >
                          {meta.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                        </select>
                      </div>
                    )}
                  </div>

                  {isClosed ? (
                    <div className="flex flex-col justify-center rounded-xl bg-slate-50 p-4 text-xs text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                      <p className="font-bold text-slate-700 dark:text-slate-200">Report closed ({issue.status})</p>
                      <p className="mt-1">Closed reports are archived in the public timeline and cannot be transitioned further.</p>
                    </div>
                  ) : (
                    <form className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60" onSubmit={event => update(event, issue)}>
                      <label className="field-label" htmlFor={`status-${issue.id}`}>Update status</label>
                      <select
                        id={`status-${issue.id}`}
                        className="field-control !mb-2"
                        value={status[issue.id] || allowedNext[0]}
                        onChange={event => setStatus(current => ({ ...current, [issue.id]: event.target.value }))}
                      >
                        {allowedNext.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                      <textarea
                        className="field-control !mb-2 min-h-16 text-xs"
                        minLength="5"
                        maxLength="500"
                        required
                        value={notes[issue.id] || ''}
                        onChange={event => setNotes(current => ({ ...current, [issue.id]: event.target.value }))}
                        placeholder="Public progress note (required)"
                      />
                      <input
                        className="mb-2 block w-full text-[10px] text-slate-500"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        aria-label="Optional after photo"
                      />
                      <Button type="submit" disabled={busyId === issue.id} className="w-full !py-2 text-xs">
                        {busyId === issue.id ? <LoaderCircle className="animate-spin" size={13} /> : <CheckCircle2 size={13} />}
                        {busyId === issue.id ? 'Saving…' : 'Save public update'}
                      </Button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <Empty icon={CheckCircle2} title="Your queue is clear" detail="No reports match the current queue filters." />
        )}
      </Card>
    </div>
  );
}

function AdminCatalog({ meta, refresh, notify }) {
  const [department, setDepartment] = useState({ name: '', description: '' });
  const [ward, setWard] = useState({ name: '', latitude: '12.9716', longitude: '77.5946' });
  const [busy, setBusy] = useState(false);

  const addDepartment = async event => {
    event.preventDefault();
    setBusy(true);
    try {
      await api('/admin/departments', { method: 'POST', body: department });
      setDepartment({ name: '', description: '' });
      notify('Department added.');
      refresh();
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const addWard = async event => {
    event.preventDefault();
    setBusy(true);
    try {
      await api('/admin/wards', {
        method: 'POST',
        body: { ...ward, latitude: Number(ward.latitude), longitude: Number(ward.longitude) }
      });
      setWard({ name: '', latitude: '12.9716', longitude: '77.5946' });
      notify('Ward added.');
      refresh();
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mt-6 overflow-hidden">
      <details>
        <summary className="cursor-pointer list-none border-b border-slate-100 p-5 dark:border-slate-800">
          <span className="font-extrabold">Manage departments &amp; wards</span>
          <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
            Edit service teams, ward names and map centers
          </span>
        </summary>
        <div className="grid gap-5 p-5 lg:grid-cols-2">
          <div>
            <h3 className="mb-3 text-sm font-extrabold">
              Departments <span className="text-slate-400">({meta.departments.length})</span>
            </h3>
            <div className="space-y-2">
              {meta.departments.map(item => (
                <CatalogRow key={item.id} item={item} type="departments" refresh={refresh} notify={notify} />
              ))}
            </div>
            <form onSubmit={addDepartment} className="mt-4 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <p className="mb-2 text-xs font-extrabold">Add department</p>
              <input
                className="field-control !mb-2"
                required
                minLength="2"
                maxLength="80"
                aria-label="New department name"
                placeholder="Department name"
                value={department.name}
                onChange={event => setDepartment({ ...department, name: event.target.value })}
              />
              <input
                className="field-control !mb-2"
                maxLength="250"
                aria-label="Department description"
                placeholder="Service description"
                value={department.description}
                onChange={event => setDepartment({ ...department, description: event.target.value })}
              />
              <Button type="submit" disabled={busy} className="!py-2 text-xs">
                <Plus size={13} /> Add department
              </Button>
            </form>
          </div>

          <div>
            <h3 className="mb-3 text-sm font-extrabold">
              Wards <span className="text-slate-400">({meta.wards.length})</span>
            </h3>
            <div className="max-h-80 space-y-2 overflow-auto">
              {meta.wards.map(item => (
                <CatalogRow key={item.id} item={item} type="wards" refresh={refresh} notify={notify} />
              ))}
            </div>
            <form onSubmit={addWard} className="mt-4 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <p className="mb-2 text-xs font-extrabold">Add ward</p>
              <input
                className="field-control !mb-2"
                required
                minLength="2"
                maxLength="80"
                aria-label="New ward name"
                placeholder="Ward name"
                value={ward.name}
                onChange={event => setWard({ ...ward, name: event.target.value })}
              />
              <div className="mb-2 grid grid-cols-2 gap-2">
                <input
                  className="field-control"
                  required
                  type="number"
                  step="any"
                  min="-90"
                  max="90"
                  aria-label="Ward latitude"
                  placeholder="Latitude"
                  value={ward.latitude}
                  onChange={event => setWard({ ...ward, latitude: event.target.value })}
                />
                <input
                  className="field-control"
                  required
                  type="number"
                  step="any"
                  min="-180"
                  max="180"
                  aria-label="Ward longitude"
                  placeholder="Longitude"
                  value={ward.longitude}
                  onChange={event => setWard({ ...ward, longitude: event.target.value })}
                />
              </div>
              <Button type="submit" disabled={busy} className="!py-2 text-xs">
                <Plus size={13} /> Add ward
              </Button>
            </form>
          </div>
        </div>
      </details>
    </Card>
  );
}

function CatalogRow({ item, type, refresh, notify }) {
  const [values, setValues] = useState({
    name: item.name,
    description: item.description || '',
    latitude: String(item.latitude ?? ''),
    longitude: String(item.longitude ?? '')
  });
  const [busy, setBusy] = useState(false);

  const save = async event => {
    event.preventDefault();
    setBusy(true);
    const body = type === 'wards'
      ? { name: values.name, latitude: Number(values.latitude), longitude: Number(values.longitude) }
      : { name: values.name, description: values.description };
    try {
      await api(`/admin/${type}/${item.id}`, { method: 'PATCH', body });
      notify(`${type === 'wards' ? 'Ward' : 'Department'} updated.`);
      refresh();
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="grid gap-2 rounded-xl border border-slate-100 p-3 dark:border-slate-700 sm:grid-cols-[1fr_auto]">
      <div className="grid gap-2 sm:grid-cols-2">
        <input
          className="field-control !py-2 !text-xs"
          required
          minLength="2"
          maxLength="80"
          aria-label={`${item.name} name`}
          value={values.name}
          onChange={event => setValues({ ...values, name: event.target.value })}
        />
        {type === 'departments' ? (
          <input
            className="field-control !py-2 !text-xs"
            maxLength="250"
            aria-label={`${item.name} description`}
            value={values.description}
            onChange={event => setValues({ ...values, description: event.target.value })}
          />
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <input
              className="field-control !py-2 !text-xs"
              required
              type="number"
              step="any"
              min="-90"
              max="90"
              aria-label={`${item.name} latitude`}
              value={values.latitude}
              onChange={event => setValues({ ...values, latitude: event.target.value })}
            />
            <input
              className="field-control !py-2 !text-xs"
              required
              type="number"
              step="any"
              min="-180"
              max="180"
              aria-label={`${item.name} longitude`}
              value={values.longitude}
              onChange={event => setValues({ ...values, longitude: event.target.value })}
            />
          </div>
        )}
      </div>
      <Button type="submit" variant="secondary" disabled={busy} className="!py-2 text-xs">Save</Button>
    </form>
  );
}
