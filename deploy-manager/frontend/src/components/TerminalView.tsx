import { useCallback, useEffect, useState } from 'react';
import { fetchTargets, pickTarget, rememberTarget } from '../api/targets';
import type { Target } from '../api/targets';
import { fetchTabs, fetchTerminalView } from '../api/terminal';
import type { TerminalResult } from '../api/terminal';

export default function TerminalView() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [tabs, setTabs] = useState<string[]>([]);
  const [selectedTargetId, setSelectedTargetId] = useState<number | null>(null);
  const [selectedTab, setSelectedTab] = useState<string | null>(null);
  const [result, setResult] = useState<TerminalResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);

  useEffect(() => {
    fetchTargets()
      .then((data) => {
        setTargets(data);
        if (data.length > 0) setSelectedTargetId(pickTarget(data));
      })
      .catch((err) => setError(err.message));

    fetchTabs()
      .then((data) => {
        setTabs(data);
        if (data.length > 0) setSelectedTab(data[0]);
      })
      .catch((err) => setError(err.message));
  }, []);

  const load = useCallback(() => {
    if (selectedTargetId == null || !selectedTab) return;
    setLoading(true);
    setError(null);
    fetchTerminalView(selectedTargetId, selectedTab)
      .then(setResult)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [selectedTargetId, selectedTab]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [autoRefresh, load]);

  return (
    <div className="card dm-view">
      <h2>Terminal View (read-only)</h2>

      <div style={{ display: 'flex', gap: 12, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <label>
          Target:{' '}
          <select
            value={selectedTargetId ?? ''}
            onChange={(e) => setSelectedTargetId(rememberTarget(Number(e.target.value)))}
          >
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.host})
              </option>
            ))}
          </select>
        </label>

        <div>
          {tabs.map((tab) => (
            <button
              key={tab}
              onClick={() => setSelectedTab(tab)}
              style={{
                marginRight: 6,
                fontWeight: tab === selectedTab ? 'bold' : 'normal',
                background: tab === selectedTab ? 'var(--blue)' : 'var(--chip)',
                color: tab === selectedTab ? '#fff' : 'var(--mut)',
                border: 'none',
                padding: '6px 12px',
                borderRadius: 4,
                cursor: 'pointer',
              }}
            >
              {tab}
            </button>
          ))}
        </div>

        <button onClick={load} disabled={loading}>
          {loading ? 'Loading...' : 'Refresh'}
        </button>

        <label>
          <input
            type="checkbox"
            checked={autoRefresh}
            onChange={(e) => setAutoRefresh(e.target.checked)}
          />{' '}
          Auto-refresh (5s)
        </label>
      </div>

      {error && <p style={{ color: '#e5484d' }}>{error}</p>}

      {result && (
        <div>
          <div style={{ fontSize: 12, color: 'var(--mut)', marginBottom: 6 }}>
            {result.target} · {result.tab} · updated{' '}
            {new Date(result.generatedAt).toLocaleTimeString()}
          </div>
          <pre
            style={{
              background: '#111',
              color: '#0f0',
              padding: 16,
              borderRadius: 6,
              overflowX: 'auto',
              maxHeight: 500,
              fontSize: 13,
              lineHeight: 1.4,
              textAlign: 'left',
            }}
          >
            {result.output}
          </pre>
        </div>
      )}
    </div>
  );
}
