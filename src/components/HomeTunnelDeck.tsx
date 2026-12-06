import { useEffect, useState } from 'react';
import {
  Power,
  CloudOff,
  Cloud,
  ChevronRight,
  ArrowDown,
  ArrowUp,
  FileInput,
  Send,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import type { TunnelProfile, TunnelSessionState } from '../types/network';

interface HomeTunnelDeckProps {
  profile: TunnelProfile;
  session: TunnelSessionState;
  pinging: boolean;
  onToggleConnect: () => void;
  onPing: () => void;
  onOpenConfigs: () => void;
  onOpenLogs: () => void;
  onOpenAi: () => void;
  onSendTunnelRequest: (method: 'GET' | 'HEAD', path: string) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(connectedAt: number | null, tick: number): string {
  if (!connectedAt) return '00:00';
  const totalSec = Math.max(0, Math.floor((tick - connectedAt) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function modeShortLabel(mode: TunnelProfile['mode']): string {
  switch (mode) {
    case 'ssh_payload':
      return 'ssh';
    case 'ssl_sni':
      return 'ssl';
    case 'ws_ssl':
      return 'ws';
    case 'slowdns':
      return 'dns';
    case 'v2ray':
      return 'v2ray';
  }
}

export function HomeTunnelDeck({
  profile,
  session,
  pinging,
  onToggleConnect,
  onPing,
  onOpenConfigs,
  onOpenLogs,
  onOpenAi,
  onSendTunnelRequest,
}: HomeTunnelDeckProps) {
  const [nowTick, setNowTick] = useState(Date.now());
  const [reqPath, setReqPath] = useState('/');
  const [reqMethod, setReqMethod] = useState<'GET' | 'HEAD'>('GET');
  const [sendingReq, setSendingReq] = useState(false);

  useEffect(() => {
    if (session.status !== 'connected') return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [session.status]);

  const isConnected = session.status === 'connected';
  const isConnecting = session.status === 'connecting';
  const isError = session.status === 'error';

  const handleSendReq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isConnected || sendingReq) return;
    setSendingReq(true);
    try {
      await onSendTunnelRequest(reqMethod, reqPath || '/');
    } finally {
      setSendingReq(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
      {/* Primary NPV-Style Tunnel Deck */}
      <div className="mx-auto flex w-full max-w-md flex-col items-center gap-5 lg:col-span-5 lg:max-w-none">
        {/* Large Circular Power Button */}
        <div className="relative my-2 flex items-center justify-center">
          {isConnecting && (
            <div
              aria-hidden="true"
              className="absolute inset-0 rounded-full border-[3px] border-red-500 border-t-transparent animate-spin"
            />
          )}
          <button
            type="button"
            onClick={onToggleConnect}
            disabled={isConnecting}
            aria-label={
              isConnected
                ? 'Disconnect tunnel'
                : isConnecting
                  ? 'Connecting tunnel'
                  : 'Connect tunnel'
            }
            className={`group relative flex h-40 w-40 items-center justify-center rounded-full border-[2.5px] transition-all duration-200 active:scale-[0.97] sm:h-44 sm:w-44 ${
              isConnected
                ? 'border-red-600 bg-red-50/70 text-red-600 shadow-[0_0_36px_rgba(220,38,38,0.22)] dark:border-red-500 dark:bg-red-950/35 dark:text-red-500'
                : isConnecting
                  ? 'border-transparent bg-zinc-200/70 text-red-600 dark:bg-zinc-900 dark:text-red-400'
                  : 'border-zinc-400/75 bg-zinc-200/55 text-zinc-600 hover:border-red-500/80 hover:text-red-600 dark:border-zinc-700 dark:bg-[#141418] dark:text-zinc-400 dark:hover:border-red-500/80 dark:hover:text-red-400'
            }`}
          >
            <Power className="h-14 w-14 stroke-[2.2]" />
          </button>
        </div>

        {/* Connection Status Card */}
        <div className="w-full rounded-2xl border border-zinc-200/90 bg-[#ECEEF0] p-4 dark:border-zinc-800 dark:bg-[#141418]">
          <div className="flex items-center gap-3.5">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors ${
                isConnected
                  ? 'bg-red-600 text-white shadow-sm shadow-red-600/30'
                  : isError
                    ? 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-400'
                    : 'bg-zinc-300/70 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
              }`}
            >
              {isConnecting ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : isConnected ? (
                <Cloud className="h-5 w-5" />
              ) : isError ? (
                <AlertCircle className="h-5 w-5" />
              ) : (
                <CloudOff className="h-5 w-5" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-sm font-semibold tracking-[0.14em] ${
                    isConnected
                      ? 'text-red-600 dark:text-red-400'
                      : isError
                        ? 'text-red-700 dark:text-red-400'
                        : 'text-zinc-700 dark:text-zinc-200'
                  }`}
                >
                  {isConnected
                    ? 'CONNECTED'
                    : isConnecting
                      ? 'CONNECTING'
                      : isError
                        ? 'FAILED'
                        : 'NOT CONNECTED'}
                </span>
                {isConnected && (
                  <span className="font-mono text-xs font-medium tabular-nums text-zinc-600 dark:text-zinc-400">
                    {formatDuration(session.connectedAt, nowTick)}
                  </span>
                )}
              </div>

              <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                {isConnected
                  ? `Active socket to ${session.endpoint ?? profile.targetHost} · ${session.statusLine || 'TLS/TCP ready'}`
                  : isConnecting
                    ? `Resolving ${profile.targetHost}:${profile.targetPort} and running handshake...`
                    : isError
                      ? session.errorMessage || 'Handshake failed. Check Logs for details.'
                      : 'Choose a configuration, then tap the power button to connect.'}
              </p>
            </div>
          </div>
        </div>

        {/* Active Configuration Card */}
        <div className="w-full rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-[#121216]">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400">
              <FileInput className="h-5 w-5" />
            </div>

            <button
              type="button"
              onClick={onOpenConfigs}
              className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium tracking-[0.14em] text-zinc-500 dark:text-zinc-400">
                  ACTIVE CONFIGURATION
                </div>
                <div className="mt-1 truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {profile.name}
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <span className="truncate font-mono">
                    {profile.lockedFields?.hostAndSni
                      ? '••••••••••••'
                      : `${profile.targetHost}:${profile.targetPort}`}
                  </span>
                  <span className="shrink-0 font-mono font-medium text-zinc-600 dark:text-zinc-300">
                    {modeShortLabel(profile.mode)}
                  </span>
                </div>
                {profile.notes && (
                  <div className="mt-0.5 truncate text-[11px] text-zinc-400 dark:text-zinc-500">
                    {profile.notes}
                  </div>
                )}
              </div>
              <ChevronRight className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
            </button>
          </div>

          {/* Ping & Expiry Row */}
          <div className="mt-4 flex items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-amber-600 dark:text-amber-400">
                  Ping
                </span>
                <span className="font-mono font-semibold tabular-nums text-zinc-800 dark:text-zinc-200">
                  {session.pingMs !== null ? `${session.pingMs} ms` : '—'}
                </span>
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {profile.expiresAt ? `Exp: ${profile.expiresAt}` : 'Never'}
              </div>
            </div>

            <button
              type="button"
              onClick={onPing}
              disabled={pinging || isConnecting}
              className="min-h-[44px] rounded-xl px-5 text-xs font-semibold text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:text-red-400 dark:hover:bg-red-950/50"
            >
              {pinging ? 'Pinging...' : 'Ping'}
            </button>
          </div>

          {/* Divider + Downlink / Uplink */}
          <div className="mt-4 grid grid-cols-2 gap-4 border-t border-zinc-200/80 pt-4 text-center dark:border-zinc-800">
            <div>
              <div className="text-[11px] font-medium tracking-[0.14em] text-zinc-500 dark:text-zinc-400">
                DOWNLINK
              </div>
              <div className="mt-1.5 inline-flex items-center justify-center gap-1.5 font-mono text-xs font-semibold tabular-nums text-zinc-800 dark:text-zinc-200">
                <ArrowDown className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                <span>{formatBytes(session.downlinkBytes)}</span>
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium tracking-[0.14em] text-zinc-500 dark:text-zinc-400">
                UPLINK
              </div>
              <div className="mt-1.5 inline-flex items-center justify-center gap-1.5 font-mono text-xs font-semibold tabular-nums text-zinc-800 dark:text-zinc-200">
                <ArrowUp className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                <span>{formatBytes(session.uplinkBytes)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Column: Live Session Activity & Real HTTP Request Runner (Desktop + Active Mobile) */}
      <div className="flex flex-col gap-5 lg:col-span-7">
        {/* Send Real HTTP Request through Active Tunnel */}
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-[#121216]">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Live Socket Request
              </h2>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                Send an HTTP request over the active tunnel endpoint and update real uplink/downlink byte counters.
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={onOpenAi}
                className="text-xs font-medium text-zinc-600 hover:text-red-600 whitespace-nowrap shrink-0 dark:text-zinc-400 dark:hover:text-red-400"
              >
                AI Assist
              </button>
              <button
                type="button"
                onClick={onOpenLogs}
                className="text-xs font-medium text-red-600 hover:text-red-500 whitespace-nowrap shrink-0 dark:text-red-400"
              >
                Full Logs
              </button>
            </div>
          </div>

          <form onSubmit={handleSendReq} className="flex flex-col gap-2.5 sm:flex-row">
            <select
              value={reqMethod}
              onChange={(e) => setReqMethod(e.target.value as 'GET' | 'HEAD')}
              disabled={!isConnected}
              className="rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2.5 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            >
              <option value="GET">GET</option>
              <option value="HEAD">HEAD</option>
            </select>
            <input
              type="text"
              value={reqPath}
              onChange={(e) => setReqPath(e.target.value)}
              disabled={!isConnected}
              placeholder="/get or /"
              className="min-w-0 flex-1 rounded-xl border border-zinc-300 bg-zinc-50 px-3.5 py-2.5 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
            <button
              type="submit"
              disabled={!isConnected || sendingReq}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Send className="h-3.5 w-3.5" />
              {sendingReq ? 'Sending...' : 'Send Request'}
            </button>
          </form>
        </div>

        {/* Recent Event Stream & Response Preview */}
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-[#121216]">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Tunnel Diagnostics
            </h2>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              {session.logs.length} events
            </span>
          </div>

          {session.logs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-200 px-4 py-8 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
              Tap the power button to run DNS resolution, TCP/TLS handshake, and payload injection against{' '}
              <span className="font-mono">{profile.targetHost}:{profile.targetPort}</span>.
            </div>
          ) : (
            <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-xl bg-zinc-50 p-3.5 font-mono text-xs dark:bg-[#09090B]">
              {session.logs.slice(-12).map((entry, idx) => {
                const stageColor =
                  entry.stage === 'ERROR'
                    ? 'text-red-600 dark:text-red-400'
                    : entry.stage === 'HTTP'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : entry.stage === 'TLS'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-zinc-500 dark:text-zinc-400';

                return (
                  <div key={`${entry.ts}-${idx}`} className="flex gap-2 break-all">
                    <span className="shrink-0 tabular-nums text-zinc-400 dark:text-zinc-600">
                      {entry.ts}
                    </span>
                    <span className={`w-14 shrink-0 font-semibold ${stageColor}`}>
                      {entry.stage}
                    </span>
                    <span className="text-zinc-800 dark:text-zinc-200">
                      {entry.message}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {session.rawResponse && (
            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Last Wire Response</span>
                {session.statusLine && (
                  <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    {session.statusLine}
                  </span>
                )}
              </div>
              <pre className="max-h-40 overflow-auto rounded-xl border border-zinc-200 bg-zinc-50 p-3 font-mono text-[11px] whitespace-pre-wrap break-all text-zinc-800 dark:border-zinc-800 dark:bg-[#09090B] dark:text-zinc-200">
                {session.rawResponse}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
