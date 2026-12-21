import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Filter, Map, MapPin, Plus, Search, X } from 'lucide-react';
import { api } from '../api';
import { IssueCard } from '../components/IssueCard';
import { LocationMap } from '../components/MapPicker';
import {
  Button, Card, Empty, ErrorState, Loading, PageTitle, categories, cls, statuses
} from '../components/ui';

function FilterSelect({ label, allLabel, value, onChange, options }) {
  const id = `filter-${label.toLowerCase().replaceAll(' ', '-')}`;
  return (
    <div className="mt-4">
      <label className="field-label" htmlFor={id}>{label}</label>
      <select id={id} className="field-control" value={value} onChange={event => onChange(event.target.value)}>
        <option value="">{allLabel}</option>
        {options.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    </div>
  );
}

export function Explore() {
  const [filters, setFilters] = useState({
    category: '',
    status: '',
    wardId: '',
    departmentId: '',
    overdue: false,
    sort: 'newest'
  });
  const [view, setView] = useState('map');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [meta, setMeta] = useState({ wards: [], departments: [] });
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    api('/meta').then(setMeta).catch(() => {});
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    const query = new URLSearchParams();
    if (filters.category) query.set('category', filters.category);
    if (filters.status) query.set('status', filters.status);
    if (filters.wardId) query.set('wardId', filters.wardId);
    if (filters.departmentId) query.set('departmentId', filters.departmentId);
    if (filters.overdue) query.set('overdue', 'true');
    if (filters.sort && filters.sort !== 'newest') query.set('sort', filters.sort);
    if (debouncedSearch) query.set('q', debouncedSearch);

    try {
      const res = await api(`/issues?${query}`);
      setIssues(res.issues);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [filters, debouncedSearch]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const onFilter = (key, value) => setFilters(current => ({ ...current, [key]: value }));

  const resetFilters = () => {
    setFilters({ category: '', status: '', wardId: '', departmentId: '', overdue: false, sort: 'newest' });
    setSearch('');
  };

  const activeFilterCount = [
    filters.category,
    filters.status,
    filters.wardId,
    filters.departmentId,
    filters.overdue,
    debouncedSearch
  ].filter(Boolean).length;

  const selectedWardCenter = useMemo(() => {
    if (!filters.wardId) return null;
    const ward = meta.wards.find(item => String(item.id) === String(filters.wardId));
    return ward ? [ward.latitude, ward.longitude] : null;
  }, [filters.wardId, meta.wards]);

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-7 sm:px-7">
      <PageTitle
        eyebrow="Metro City · live map"
        title="Explore local issues"
        description="Every pin is a public report. Filter by type, status, department or ward to see what’s happening near you."
        action={<Button to="/report"><Plus size={16} /> Report an issue</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <label className="search-field flex-1 sm:max-w-sm">
          <Search size={16} />
          <input
            aria-label="Search reports"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search reports or streets"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearch('')}
              className="text-slate-400 hover:text-slate-600"
            >
              <X size={14} />
            </button>
          )}
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Sort reports"
            value={filters.sort}
            onChange={event => onFilter('sort', event.target.value)}
            className="field-control !w-auto !py-2 !text-xs font-semibold"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="upvotes">Most supported</option>
            <option value="votes">Top monthly votes</option>
          </select>

          <Button variant="secondary" className="lg:hidden" onClick={() => setShowFilters(value => !value)}>
            <Filter size={15} /> Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Button>

          <div className="flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-[#102235]">
            <button
              type="button"
              className={cls('rounded-lg px-3 py-2 text-xs font-bold', view === 'map' ? 'bg-navy-900 text-white dark:bg-teal-600' : 'text-slate-500')}
              onClick={() => setView('map')}
            >
              <Map size={14} className="mr-1 inline" />Map
            </button>
            <button
              type="button"
              className={cls('rounded-lg px-3 py-2 text-xs font-bold', view === 'list' ? 'bg-navy-900 text-white dark:bg-teal-600' : 'text-slate-500')}
              onClick={() => setView('list')}
            >
              <Activity size={14} className="mr-1 inline" />List
            </button>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
        <aside className={cls('filter-panel', showFilters ? 'block' : 'hidden lg:block')}>
          <div className="flex items-center justify-between">
            <h2 className="font-extrabold">Filters</h2>
            {activeFilterCount > 0 && (
              <button type="button" className="text-xs font-bold text-teal-700 dark:text-teal-300" onClick={resetFilters}>
                Reset ({activeFilterCount})
              </button>
            )}
          </div>

          <FilterSelect
            label="Category"
            allLabel="All categories"
            value={filters.category}
            onChange={value => onFilter('category', value)}
            options={categories}
          />
          <FilterSelect
            label="Report status"
            allLabel="All statuses"
            value={filters.status}
            onChange={value => onFilter('status', value)}
            options={statuses}
          />

          {meta.departments.length > 0 && (
            <div className="mt-4">
              <label className="field-label" htmlFor="department-filter">Department</label>
              <select
                id="department-filter"
                className="field-control"
                value={filters.departmentId}
                onChange={event => onFilter('departmentId', event.target.value)}
              >
                <option value="">All departments</option>
                {meta.departments.map(dept => (
                  <option key={dept.id} value={dept.id}>{dept.name}</option>
                ))}
              </select>
            </div>
          )}

          {meta.wards.length > 0 && (
            <div className="mt-4">
              <label className="field-label" htmlFor="ward-filter">Ward</label>
              <select
                id="ward-filter"
                className="field-control"
                value={filters.wardId}
                onChange={event => onFilter('wardId', event.target.value)}
              >
                <option value="">All wards</option>
                {meta.wards.map(ward => (
                  <option key={ward.id} value={ward.id}>{ward.name}</option>
                ))}
              </select>
            </div>
          )}

          <label className="mt-4 flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-600 dark:text-slate-300">
            <input
              className="accent-teal-600"
              type="checkbox"
              checked={filters.overdue}
              onChange={event => onFilter('overdue', event.target.checked)}
            />
            Overdue SLA only
          </label>

          <div className="mt-6 border-t border-slate-100 pt-4 dark:border-slate-700">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Map key</p>
            <div className="mt-3 space-y-2">
              {Object.entries({
                Reported: 'bg-red-500',
                Acknowledged: 'bg-amber-500',
                'In Progress': 'bg-blue-500',
                Resolved: 'bg-teal-600',
                Rejected: 'bg-slate-400'
              }).map(([label, color]) => (
                <div key={label} className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className={cls('h-2.5 w-2.5 rounded-full', color)} />
                  {label}
                </div>
              ))}
            </div>
          </div>
        </aside>

        <section>
          {error ? (
            <ErrorState message={error} retry={refresh} />
          ) : loading ? (
            <Loading />
          ) : view === 'map' ? (
            <div className="relative h-[68vh] min-h-[480px] overflow-hidden rounded-2xl border border-slate-200 shadow-card dark:border-slate-800">
              <LocationMap
                issues={issues}
                center={selectedWardCenter || [12.9716, 77.5946]}
                interactive={false}
                height="100%"
                zoom={selectedWardCenter ? 15 : 13}
              />
              <div className="absolute right-4 top-4 z-[500] rounded-xl bg-white/95 px-3 py-2 text-xs font-bold shadow-lg dark:bg-navy-900/95">
                {issues.length} {issues.length === 1 ? 'report' : 'reports'} in view
              </div>
              <div className="absolute bottom-4 right-4 z-[500] max-h-[38%] w-[min(94%,360px)] space-y-2 overflow-auto rounded-2xl bg-white/95 p-3 shadow-xl backdrop-blur dark:bg-navy-900/95">
                {issues.length > 0 ? (
                  <>
                    {issues.slice(0, 4).map(issue => <IssueCard key={issue.id} issue={issue} compact />)}
                    {issues.length > 4 && (
                      <button
                        type="button"
                        onClick={() => setView('list')}
                        className="w-full py-1.5 text-center text-[11px] font-bold text-teal-700 hover:underline dark:text-teal-300"
                      >
                        Switch to list view for all {issues.length} reports →
                      </button>
                    )}
                  </>
                ) : (
                  <div className="p-3 text-center">
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-200">No reports match these filters</p>
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="mt-1.5 text-xs font-bold text-teal-700 hover:underline dark:text-teal-300"
                      >
                        Reset filters
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : issues.length ? (
            <div className="space-y-3">
              {issues.map(issue => <IssueCard key={issue.id} issue={issue} />)}
            </div>
          ) : (
            <Card>
              <Empty
                icon={MapPin}
                title="Nothing matches these filters"
                detail="Try widening the map filters or be the first to report an issue."
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    {activeFilterCount > 0 && (
                      <Button variant="secondary" onClick={resetFilters}>Reset filters</Button>
                    )}
                    <Button to="/report">Report an issue</Button>
                  </div>
                }
              />
            </Card>
          )}
        </section>
      </div>
    </div>
  );
}
