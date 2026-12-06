import { useState } from 'react';
import { Play, Download, ArrowUpRight, Search } from 'lucide-react';
import type { HostCheckRow } from '../types/network';

interface HostCheckerViewProps {
  onSendToInjector: (host: string, port: number, useTls: boolean) => void;
}

const DEFAULT_HOSTS = [
  'https://cloudflare.com',
  'https://httpbin.org/get',
  'https://example.com',
  'http://example.com',
].join('\n');

export function HostCheckerView({ onSendToInjector }: HostCheckerViewProps) {
  const [hostsText, setHostsText] = useState(DEFAULT_HOSTS);
  const [method, setMethod] = useState<'HEAD' | 'GET' | 'OPTIONS'>('HEAD');
  const [customHostHeader, setCustomHostHeader] = useState('');
  const [userAgent, setUserAgent] = useState('NetCustom-HostChecker/1.0');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<HostCheckRow[]>([]);
  const [filter, setFilter] = useState<'all' | 'ok' | 'error'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const runCheck = async () => {
    const hosts = hostsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 10);

    if (hosts.length === 0) {
      setError('Enter at least one hostname or URL.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/api/host-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hosts,
          method,
          customHostHeader: customHostHeader.trim() || undefined,
          userAgent: userAgent.trim() || undefined,
        }),
      });
      const data = await resp.json();
      if (!data.ok) {
        setError(data.error || 'Host check failed.');
      } else {
        setRows(data.results as HostCheckRow[]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setLoading(false);
    }
  };

  const exportCsv = () => {
    if (!rows.length) return;
    const header = ['Host', 'IP', 'Port', 'Status', 'Message', 'Server', 'CDN', 'TLS', 'LatencyMs'];
    const csvLines = [
      header.join(','),
      ...rows.map((r) =>
        [
          r.host,
          r.ip,
          r.port,
          r.statusCode,
          `"${(r.statusMessage || '').replace(/"/g, '""')}"`,
          `"${(r.server || '').replace(/"/g, '""')}"`,
          `"${(r.cdnHint || '').replace(/"/g, '""')}"`,
          r.tlsProtocol || 'None',
          r.latencyMs,
        ].join(',')
      ),
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'netcustom-host-check.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredRows = rows.filter((row) => {
    if (filter === 'ok' && (!row.ok || row.statusCode >= 400)) return false;
    if (filter === 'error' && row.ok && row.statusCode < 400) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        row.host.toLowerCase().includes(q) ||
        row.server.toLowerCase().includes(q) ||
        row.cdnHint.toLowerCase().includes(q) ||
        row.ip.includes(q)
      );
    }
    return true;
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            Host Checker
          </h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Probe up to 10 hosts concurrently to inspect HTTP status codes, CDN edge servers, and custom Host header behavior.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={exportCsv}
            disabled={!rows.length}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-40 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={runCheck}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-xs shadow-red-600/20 transition-colors hover:bg-red-500 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {loading ? 'Checking...' : 'Check Hosts'}
          </button>
        </div>
      </div>

      {/* Input Panel */}
      <div className="grid grid-cols-1 gap-5 rounded-xl border border-zinc-200 bg-white p-5 lg:grid-cols-12 dark:border-zinc-800/90 dark:bg-[#121216]">
        <div className="lg:col-span-7">
          <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
            Target Hosts or URLs (1 per line, max 10)
          </label>
          <textarea
            value={hostsText}
            onChange={(e) => setHostsText(e.target.value)}
            rows={5}
            spellCheck={false}
            placeholder="https://cloudflare.com&#10;https://example.com"
            className="w-full rounded-lg border border-zinc-300 bg-zinc-50 p-3 font-mono text-xs leading-relaxed text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
          />
        </div>

        <div className="flex flex-col justify-between gap-3.5 lg:col-span-5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                HTTP Method
              </label>
              <select
                value={method}
                onChange={(e) =>
                  setMethod(e.target.value as 'HEAD' | 'GET' | 'OPTIONS')
                }
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              >
                <option value="HEAD">HEAD</option>
                <option value="GET">GET</option>
                <option value="OPTIONS">OPTIONS</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Custom Host Header
              </label>
              <input
                type="text"
                value={customHostHeader}
                onChange={(e) => setCustomHostHeader(e.target.value)}
                placeholder="Optional spoof Host"
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              User-Agent
            </label>
            <input
              type="text"
              value={userAgent}
              onChange={(e) => setUserAgent(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}
        </div>
      </div>

      {/* Results Table */}
      <div className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800/90 dark:bg-[#121216]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-5 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-[#09090B]">
            {(
              [
                ['all', `All (${rows.length})`],
                ['ok', 'Healthy (2xx/3xx)'],
                ['error', 'Errors / 4xx+'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  filter === key
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-red-600/20 dark:text-red-300'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter host, IP, or server..."
              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 py-1.5 pl-8 pr-3 text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                <th className="px-5 py-2.5 font-medium">Host</th>
                <th className="px-4 py-2.5 font-medium">Resolved IP</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Server / Edge</th>
                <th className="px-4 py-2.5 font-medium">TLS</th>
                <th className="px-4 py-2.5 text-right font-medium">Latency</th>
                <th className="px-5 py-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {loading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i} className="h-10">
                    <td colSpan={7} className="px-5 py-2.5">
                      <div className="h-4 w-full animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                    </td>
                  </tr>
                ))
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-5 py-10 text-center text-xs text-zinc-500 dark:text-zinc-400"
                  >
                    {rows.length === 0
                      ? 'Run Check Hosts above to measure live HTTP responses and CDN headers.'
                      : 'No results match the current filter.'}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row, idx) => {
                  const statusTone = !row.ok
                    ? 'text-red-600 dark:text-red-400'
                    : row.statusCode < 400
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400';

                  return (
                    <tr
                      key={`${row.input}-${idx}`}
                      className="h-10 transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/30"
                    >
                      <td className="max-w-[220px] truncate px-5 py-2 font-mono font-medium text-zinc-900 dark:text-zinc-100">
                        {row.host || row.input}
                      </td>
                      <td className="px-4 py-2 font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                        {row.ip}
                        {row.port ? `:${row.port}` : ''}
                      </td>
                      <td className={`px-4 py-2 font-mono font-semibold tabular-nums ${statusTone}`}>
                        {row.ok
                          ? `${row.statusCode} ${row.statusMessage}`
                          : `Failed · ${row.statusMessage}`}
                      </td>
                      <td className="max-w-[180px] truncate px-4 py-2 text-zinc-700 dark:text-zinc-300">
                        {row.server} · {row.cdnHint}
                      </td>
                      <td className="px-4 py-2 font-mono text-zinc-600 dark:text-zinc-400">
                        {row.tlsProtocol ?? 'Plain'}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                        {row.latencyMs}ms
                      </td>
                      <td className="px-5 py-2 text-right">
                        <button
                          type="button"
                          disabled={!row.ok}
                          onClick={() =>
                            onSendToInjector(
                              row.host,
                              row.port || 443,
                              Boolean(row.tlsProtocol)
                            )
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-red-600 transition-colors hover:text-red-500 disabled:opacity-30 whitespace-nowrap shrink-0 dark:text-red-400"
                        >
                          Use Host
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
