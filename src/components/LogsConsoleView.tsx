import { useState } from 'react';
import { Copy, Check, Trash2, Sparkles, Loader2, AlertCircle } from 'lucide-react';
import type {
  AiDiagnosisResult,
  TunnelMode,
  TunnelProfile,
  TunnelSessionState,
} from '../types/network';

interface LogsConsoleViewProps {
  activeProfile: TunnelProfile;
  session: TunnelSessionState;
  onClearLogs: () => void;
  onApplyProfilePatch: (patch: Partial<TunnelProfile>, toastText?: string) => void;
}

export function LogsConsoleView({
  activeProfile,
  session,
  onClearLogs,
  onApplyProfilePatch,
}: LogsConsoleViewProps) {
  const [subTab, setSubTab] = useState<'logs' | 'response' | 'tls'>('logs');
  const [copied, setCopied] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState<AiDiagnosisResult | null>(null);

  const handleCopy = async () => {
    if (!session.logs.length) return;
    const text = session.logs
      .map((l) => `[${l.ts}] [${l.stage}] ${l.message}`)
      .join('\n');
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDiagnose = async () => {
    if (diagnosing) return;
    setDiagnosing(true);
    setDiagError(null);
    try {
      const resp = await fetch('/api/ai/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: activeProfile, session }),
      });
      const data = await resp.json();
      if (!data.ok) {
        setDiagError(data.error || 'AI diagnosis failed.');
        return;
      }
      setDiagnosis(data.diagnosis);
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : 'AI diagnosis request failed.');
    } finally {
      setDiagnosing(false);
    }
  };

  const handleApplyPatch = () => {
    if (!diagnosis?.suggestedPatch?.applyAvailable) return;
    const p = diagnosis.suggestedPatch;
    const validModes: TunnelMode[] = [
      'ssh_payload',
      'ssl_sni',
      'ws_ssl',
      'slowdns',
      'v2ray',
    ];
    const patch: Partial<TunnelProfile> = {};
    if (p.mode && validModes.includes(p.mode as TunnelMode)) {
      patch.mode = p.mode as TunnelMode;
    }
    if (typeof p.targetPort === 'number' && p.targetPort >= 1 && p.targetPort <= 65535) {
      patch.targetPort = p.targetPort;
    }
    if (typeof p.sniHost === 'string' && p.sniHost.trim()) {
      patch.sniHost = p.sniHost.trim();
    }
    if (typeof p.useTls === 'boolean') patch.useTls = p.useTls;
    if (typeof p.usePayload === 'boolean') patch.usePayload = p.usePayload;
    if (typeof p.payload === 'string' && p.payload.trim()) {
      patch.payload = p.payload.trim();
    }
    onApplyProfilePatch(patch, 'Applied AI diagnostic fix');
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Tunnel Logs &amp; Inspector
          </h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Real-time DNS, TCP, TLS, payload chunking, and HTTP wire output.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDiagnose}
            disabled={diagnosing}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-500 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {diagnosing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Diagnosing...
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                Diagnose with AI
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleCopy}
            disabled={!session.logs.length}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Log
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setDiagnosis(null);
              setDiagError(null);
              onClearLogs();
            }}
            disabled={!session.logs.length}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        </div>
      </div>

      {diagError && (
        <div className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{diagError}</span>
        </div>
      )}

      {diagnosis && (
        <div className="space-y-2.5 rounded-2xl border border-red-200 bg-white p-4 shadow-xs dark:border-red-900/50 dark:bg-[#121216]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-red-600 dark:text-red-400" />
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {diagnosis.headline}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span
                className={`font-mono text-[11px] font-semibold uppercase ${
                  diagnosis.severity === 'healthy'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : diagnosis.severity === 'warning'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-red-600 dark:text-red-400'
                }`}
              >
                {diagnosis.severity}
              </span>
              <button
                type="button"
                onClick={() => setDiagnosis(null)}
                className="text-xs text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                Dismiss
              </button>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
            {diagnosis.rootCause}
          </p>

          {Array.isArray(diagnosis.steps) && diagnosis.steps.length > 0 && (
            <ul className="space-y-1 text-xs text-zinc-700 dark:text-zinc-300">
              {diagnosis.steps.map((step, idx) => (
                <li key={idx} className="flex gap-2">
                  <span className="font-mono text-red-600 dark:text-red-400">
                    {idx + 1}.
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ul>
          )}

          {diagnosis.suggestedPatch?.applyAvailable && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 pt-2.5 dark:border-zinc-800">
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {diagnosis.suggestedPatch.reason}
              </span>
              <button
                type="button"
                onClick={handleApplyPatch}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-500"
              >
                <Check className="h-3.5 w-3.5" />
                Apply Suggested Fix
              </button>
            </div>
          )}
        </div>
      )}

      <div className="rounded-2xl border border-zinc-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-[#121216]">
        <div className="border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
          <div className="inline-flex items-center gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-[#09090B]">
            {(
              [
                ['logs', `Console (${session.logs.length})`],
                ['response', 'HTTP Response'],
                ['tls', 'TLS Certificate'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSubTab(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  subTab === key
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-red-600/20 dark:text-red-300'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-[360px] p-4">
          {subTab === 'logs' ? (
            session.logs.length === 0 ? (
              <div className="flex h-72 items-center justify-center text-center text-xs text-zinc-500 dark:text-zinc-400">
                No tunnel logs recorded yet. Tap the power button on Home to connect.
              </div>
            ) : (
              <div className="max-h-[460px] space-y-1.5 overflow-y-auto font-mono text-xs leading-relaxed">
                {session.logs.map((entry, idx) => {
                  const stageColor =
                    entry.stage === 'ERROR'
                      ? 'text-red-600 dark:text-red-400'
                      : entry.stage === 'HTTP'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : entry.stage === 'TLS'
                          ? 'text-rose-600 dark:text-rose-400'
                          : entry.stage === 'PAYLOAD'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-zinc-500 dark:text-zinc-400';

                  return (
                    <div key={`${entry.ts}-${idx}`} className="flex gap-2.5 break-all">
                      <span className="shrink-0 tabular-nums text-zinc-400 dark:text-zinc-600">
                        {entry.ts}
                      </span>
                      <span className={`w-16 shrink-0 font-semibold ${stageColor}`}>
                        {entry.stage}
                      </span>
                      <span className="text-zinc-800 dark:text-zinc-200">
                        {entry.message}
                      </span>
                    </div>
                  );
                })}
              </div>
            )
          ) : subTab === 'response' ? (
            session.rawResponse ? (
              <div className="space-y-4">
                {session.statusLine && (
                  <div className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    {session.statusLine}
                  </div>
                )}
                {Object.keys(session.headers).length > 0 && (
                  <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                    {Object.entries(session.headers).map(([k, v]) => (
                      <div key={k} className="grid grid-cols-12 gap-2 px-3 py-1.5 font-mono text-xs">
                        <span className="col-span-4 truncate font-medium text-zinc-500 dark:text-zinc-400">
                          {k}
                        </span>
                        <span className="col-span-8 break-all text-zinc-900 dark:text-zinc-100">
                          {v}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <pre className="max-h-72 overflow-auto rounded-xl border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs whitespace-pre-wrap break-all text-zinc-800 dark:border-zinc-800 dark:bg-[#09090B] dark:text-zinc-200">
                  {session.rawResponse}
                </pre>
              </div>
            ) : (
              <div className="flex h-72 items-center justify-center text-xs text-zinc-500 dark:text-zinc-400">
                No HTTP response captured yet.
              </div>
            )
          ) : session.tlsInfo ? (
            <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {[
                ['Protocol', session.tlsInfo.protocol ?? 'Unknown'],
                ['Cipher Suite', session.tlsInfo.cipher],
                ['ALPN', session.tlsInfo.alpnProtocol ?? 'None'],
                ['SNI', session.sniHost ?? 'None'],
                [
                  'Certificate Trust',
                  session.tlsInfo.authorized
                    ? 'Valid (Trusted CA)'
                    : `Untrusted (${session.tlsInfo.authorizationError ?? 'mismatch'})`,
                ],
                ['Subject CN', session.tlsInfo.subjectCN ?? 'N/A'],
                ['Issuer', session.tlsInfo.issuerCN ?? 'N/A'],
                ['Expires', session.tlsInfo.validTo ?? 'N/A'],
              ].map(([k, v]) => (
                <div key={k} className="grid grid-cols-12 gap-2 px-3.5 py-2.5 text-xs">
                  <span className="col-span-4 font-medium text-zinc-500 dark:text-zinc-400">
                    {k}
                  </span>
                  <span className="col-span-8 break-all font-mono text-zinc-900 dark:text-zinc-100">
                    {v}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex h-72 items-center justify-center text-xs text-zinc-500 dark:text-zinc-400">
              No TLS session data available for the current connection.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
