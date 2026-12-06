import { useEffect, useRef, useState } from 'react';
import {
  Home,
  Cloud,
  Info,
  MoreHorizontal,
  Sun,
  Moon,
} from 'lucide-react';
import type {
  NavTab,
  TunnelProfile,
  TunnelSessionState,
} from './types/network';
import { PRESET_PROFILES } from './utils/payload';
import { HomeTunnelDeck } from './components/HomeTunnelDeck';
import { ConfigsManagerView } from './components/ConfigsManagerView';
import { LogsConsoleView } from './components/LogsConsoleView';
import { MoreToolsView } from './components/MoreToolsView';
import {
  isCapacitorVpnRuntime,
  isNativeAndroidRuntime,
  startNativeVpnTunnel,
  stopNativeVpnTunnel,
  subscribeNativeVpnEvents,
} from './utils/nativeBridge';

const STORAGE_KEY = 'netcustom_saved_profiles_v1';

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'HOME', icon: Home },
  { id: 'configs', label: 'CONFIGS', icon: Cloud },
  { id: 'logs', label: 'LOGS', icon: Info },
  { id: 'more', label: 'MORE', icon: MoreHorizontal },
];

const INITIAL_SESSION: TunnelSessionState = {
  sessionId: null,
  status: 'disconnected',
  errorMessage: null,
  target: null,
  endpoint: null,
  sniHost: null,
  connectedAt: null,
  pingMs: null,
  uplinkBytes: 0,
  downlinkBytes: 0,
  statusLine: null,
  headers: {},
  rawResponse: '',
  tlsInfo: null,
  logs: [],
};

function loadInitialProfiles(): TunnelProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as TunnelProfile[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return PRESET_PROFILES;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [profiles, setProfiles] = useState<TunnelProfile[]>(loadInitialProfiles);
  const [activeProfile, setActiveProfile] = useState<TunnelProfile>(
    () => loadInitialProfiles()[0]
  );
  const [session, setSession] = useState<TunnelSessionState>(INITIAL_SESSION);
  const [pinging, setPinging] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    sessionIdRef.current = session.sessionId;
  }, [session.sessionId]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
    } catch {
      // Ignore storage quota errors
    }
  }, [profiles]);

  // Subscribe to native Android VpnService events when running inside Android WebView APK
  useEffect(() => {
    if (!isNativeAndroidRuntime()) return;
    return subscribeNativeVpnEvents((evt) => {
      setSession((prev) => {
        const nextStatus = evt.status ?? prev.status;
        const nextLogs =
          evt.message && evt.message.trim().length > 0
            ? [
                ...prev.logs.slice(-99),
                {
                  ts: new Date().toISOString().slice(11, 23),
                  stage: evt.stage ?? 'INFO',
                  message: evt.message,
                },
              ]
            : prev.logs;

        return {
          ...prev,
          status: nextStatus,
          connectedAt:
            nextStatus === 'connected'
              ? prev.connectedAt ?? Date.now()
              : nextStatus === 'disconnected'
                ? null
                : prev.connectedAt,
          errorMessage: nextStatus === 'error' ? evt.message ?? 'VPN Error' : null,
          uplinkBytes:
            typeof evt.uplinkBytes === 'number' ? evt.uplinkBytes : prev.uplinkBytes,
          downlinkBytes:
            typeof evt.downlinkBytes === 'number' ? evt.downlinkBytes : prev.downlinkBytes,
          logs: nextLogs,
        };
      });
    });
  }, []);

  // Live heartbeat ping while web tunnel session is connected
  useEffect(() => {
    if (isNativeAndroidRuntime()) return;
    if (session.status !== 'connected' || !session.sessionId) return;
    const interval = setInterval(async () => {
      const sid = sessionIdRef.current;
      if (!sid) return;
      try {
        const resp = await fetch('/api/tunnel/ping', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid }),
        });
        const data = await resp.json();
        if (data.ok) {
          setSession((prev) => {
            if (prev.sessionId !== sid) return prev;
            return {
              ...prev,
              pingMs: data.pingMs,
              uplinkBytes: data.uplinkBytes,
              downlinkBytes: data.downlinkBytes,
              logs: data.logEntry ? [...prev.logs.slice(-99), data.logEntry] : prev.logs,
            };
          });
        }
      } catch {
        // Keep session until manual disconnect or explicit error
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [session.status, session.sessionId]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2400);
  };

  const handleToggleConnect = async () => {
    const activeConfig = {
      sni: activeProfile.sniHost || activeProfile.targetHost,
      port: activeProfile.targetPort,
      payload: activeProfile.payload,
      sshHost: activeProfile.targetHost,
      sshUser: activeProfile.sshUsername ?? '',
      sshPass: activeProfile.sshPassword ?? '',
    };

    if (isCapacitorVpnRuntime()) {
      if (session.status === 'connected' || session.status === 'connecting') {
        try {
          await window.Capacitor?.Plugins?.NetCustomVpn?.stopVpn();
          setSession((prev) => ({
            ...prev,
            sessionId: null,
            status: 'disconnected',
            connectedAt: null,
            logs: [
              ...prev.logs,
              {
                ts: new Date().toISOString().slice(11, 23),
                stage: 'INFO',
                message: 'Capacitor NetCustomVpn stopped.',
              },
            ],
          }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to stop Capacitor VPN.';
          setSession((prev) => ({
            ...prev,
            status: 'error',
            errorMessage: msg,
          }));
        }
      } else {
        setSession((prev) => ({
          ...prev,
          status: 'connecting',
          errorMessage: null,
          target: `${activeConfig.sshHost}:${activeConfig.port}`,
          endpoint: `${activeConfig.sshHost}:${activeConfig.port}`,
          sniHost: activeConfig.sni,
        }));
        try {
          await window.Capacitor?.Plugins?.NetCustomVpn?.startVpn({
            sni: activeConfig.sni,
            port: activeConfig.port,
            payload: activeConfig.payload,
            sshHost: activeConfig.sshHost,
            sshUser: activeConfig.sshUser,
            sshPass: activeConfig.sshPass,
          });
          setSession((prev) => ({
            ...prev,
            status: 'connected',
            connectedAt: prev.connectedAt ?? Date.now(),
            logs: [
              ...prev.logs,
              {
                ts: new Date().toISOString().slice(11, 23),
                stage: 'INFO',
                message: `Capacitor NetCustomVpn started (${activeConfig.sshHost}:${activeConfig.port} · SNI ${activeConfig.sni})`,
              },
            ],
          }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Capacitor VPN start failed.';
          setSession((prev) => ({
            ...prev,
            status: 'error',
            errorMessage: msg,
            logs: [
              ...prev.logs,
              {
                ts: new Date().toISOString().slice(11, 23),
                stage: 'ERROR',
                message: msg,
              },
            ],
          }));
        }
      }
      return;
    }

    if (isNativeAndroidRuntime()) {
      if (session.status === 'connected' || session.status === 'connecting') {
        stopNativeVpnTunnel();
      } else {
        setSession((prev) => ({
          ...prev,
          status: 'connecting',
          errorMessage: null,
          target: `${activeProfile.targetHost}:${activeProfile.targetPort}`,
          endpoint: `${activeProfile.targetHost}:${activeProfile.targetPort}`,
        }));
        startNativeVpnTunnel(activeProfile);
      }
      return;
    }

    if (session.status === 'connected' && session.sessionId) {
      const sid = session.sessionId;
      void window.Capacitor?.Plugins?.NetCustomVpn?.stopVpn();
      try {
        const resp = await fetch('/api/tunnel/disconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid }),
        });
        const data = await resp.json();
        setSession((prev) => ({
          ...prev,
          sessionId: null,
          status: 'disconnected',
          connectedAt: null,
          logs: data.logEntry ? [...prev.logs, data.logEntry] : prev.logs,
        }));
      } catch {
        setSession((prev) => ({
          ...prev,
          sessionId: null,
          status: 'disconnected',
          connectedAt: null,
        }));
      }
      return;
    }

    if (session.status === 'connecting') return;

    void window.Capacitor?.Plugins?.NetCustomVpn?.startVpn({
      sni: activeConfig.sni,
      port: activeConfig.port,
      payload: activeConfig.payload,
      sshHost: activeConfig.sshHost,
      sshUser: activeConfig.sshUser,
      sshPass: activeConfig.sshPass,
    });

    setSession((prev) => ({
      ...prev,
      status: 'connecting',
      errorMessage: null,
    }));

    try {
      const resp = await fetch('/api/tunnel/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetHost: activeProfile.targetHost,
          targetPort: activeProfile.targetPort,
          proxyHost: activeProfile.proxyHost,
          proxyPort: activeProfile.proxyPort,
          sniHost: activeProfile.sniHost,
          useTls: activeProfile.useTls,
          usePayload: activeProfile.usePayload,
          useProxy: activeProfile.useProxy,
          payload: activeProfile.payload,
          splitDelayMs: activeProfile.splitDelayMs,
          timeoutMs: activeProfile.timeoutMs,
        }),
      });
      const data = await resp.json();
      if (!data.ok) {
        setSession((prev) => ({
          ...prev,
          sessionId: null,
          status: 'error',
          errorMessage: data.error || 'Connection failed.',
          logs: [...prev.logs, ...(data.logs || [])],
        }));
        return;
      }

      setSession({
        sessionId: data.sessionId,
        status: 'connected',
        errorMessage: null,
        target: data.target,
        endpoint: data.endpoint,
        sniHost: data.sniHost,
        connectedAt: Date.now(),
        pingMs: data.pingMs,
        uplinkBytes: data.uplinkBytes,
        downlinkBytes: data.downlinkBytes,
        statusLine: data.statusLine || null,
        headers: data.headers || {},
        rawResponse: data.rawResponse || '',
        tlsInfo: data.tlsInfo || null,
        logs: data.logs || [],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error.';
      setSession((prev) => ({
        ...prev,
        sessionId: null,
        status: 'error',
        errorMessage: msg,
        logs: [
          ...prev.logs,
          { ts: new Date().toISOString().slice(11, 23), stage: 'ERROR', message: msg },
        ],
      }));
    }
  };

  const handlePing = async () => {
    if (pinging) return;
    setPinging(true);
    try {
      if (session.status === 'connected' && session.sessionId) {
        const resp = await fetch('/api/tunnel/ping', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: session.sessionId }),
        });
        const data = await resp.json();
        if (data.ok) {
          setSession((prev) => ({
            ...prev,
            pingMs: data.pingMs,
            uplinkBytes: data.uplinkBytes,
            downlinkBytes: data.downlinkBytes,
            logs: data.logEntry ? [...prev.logs, data.logEntry] : prev.logs,
          }));
        } else {
          showToast(data.error || 'Ping failed');
        }
      } else {
        const resp = await fetch('/api/ping', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetHost: activeProfile.targetHost,
            targetPort: activeProfile.targetPort,
            sniHost: activeProfile.sniHost,
            useTls: activeProfile.useTls,
            useProxy: activeProfile.useProxy,
            proxyHost: activeProfile.proxyHost,
            proxyPort: activeProfile.proxyPort,
          }),
        });
        const data = await resp.json();
        if (data.ok) {
          setSession((prev) => ({
            ...prev,
            pingMs: data.latencyMs,
            logs: [
              ...prev.logs,
              {
                ts: new Date().toISOString().slice(11, 23),
                stage: 'TCP',
                message: `Ping ${data.ip}:${data.port} -> ${data.latencyMs}ms (DNS ${data.dnsMs}ms)`,
              },
            ],
          }));
        } else {
          showToast(data.error || 'Ping failed');
        }
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Ping error');
    } finally {
      setPinging(false);
    }
  };

  const handleSendTunnelRequest = async (method: 'GET' | 'HEAD', path: string) => {
    if (!session.sessionId) return;
    const resp = await fetch('/api/tunnel/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: session.sessionId,
        method,
        path,
      }),
    });
    const data = await resp.json();
    if (!data.ok) {
      showToast(data.error || 'Request failed');
      return;
    }
    setSession((prev) => ({
      ...prev,
      pingMs: data.latencyMs,
      uplinkBytes: data.uplinkBytes,
      downlinkBytes: data.downlinkBytes,
      statusLine: data.statusLine || prev.statusLine,
      rawResponse: data.rawResponse || prev.rawResponse,
      logs: data.logEntry ? [...prev.logs, data.logEntry] : prev.logs,
    }));
  };

  const handleSaveProfile = () => {
    const existingIdx = profiles.findIndex((p) => p.id === activeProfile.id);
    if (existingIdx >= 0) {
      const next = [...profiles];
      next[existingIdx] = activeProfile;
      setProfiles(next);
      showToast(`Saved "${activeProfile.name}"`);
    } else {
      setProfiles([activeProfile, ...profiles]);
      showToast(`Saved "${activeProfile.name}"`);
    }
  };

  const handleCreateProfile = () => {
    const fresh: TunnelProfile = {
      id: `profile-${Date.now()}`,
      name: `Config ${profiles.length + 1}`,
      mode: 'ws_ssl',
      targetHost: 'cloudflare.com',
      targetPort: 443,
      proxyHost: '',
      proxyPort: 8080,
      sniHost: 'cloudflare.com',
      usePayload: true,
      useTls: true,
      useProxy: false,
      keepAlive: true,
      splitDelayMs: 120,
      timeoutMs: 6000,
      payload:
        'GET / HTTP/1.1[crlf]Host: [host][crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]',
      notes: '',
    };
    setProfiles([fresh, ...profiles]);
    setActiveProfile(fresh);
  };

  const handleDeleteProfile = (id: string) => {
    if (profiles.length <= 1) return;
    const next = profiles.filter((p) => p.id !== id);
    setProfiles(next);
    if (activeProfile.id === id) setActiveProfile(next[0]);
  };

  const handleSendToInjector = (
    host: string,
    port: number,
    useTls: boolean,
    sni?: string
  ) => {
    setActiveProfile((prev) => ({
      ...prev,
      targetHost: host,
      targetPort: port,
      useTls,
      sniHost: sni ?? (useTls ? host : ''),
    }));
    setActiveTab('home');
    showToast(`Loaded ${host}:${port}`);
  };

  const handleImportProfile = (imported: TunnelProfile) => {
    setProfiles((prev) => [imported, ...prev]);
    setActiveProfile(imported);
    setActiveTab('home');
    showToast(`Imported "${imported.name}"`);
  };

  const handleApplyProfilePatch = (
    patch: Partial<TunnelProfile>,
    toastText = 'Updated configuration'
  ) => {
    setActiveProfile((prev) => {
      const updated: TunnelProfile = { ...prev, ...patch };
      setProfiles((list) =>
        list.map((item) => (item.id === updated.id ? updated : item))
      );
      return updated;
    });
    showToast(toastText);
  };

  return (
    <div className="relative flex min-h-screen flex-col bg-[#F5F6F7] text-zinc-900 dark:bg-[#09090B] dark:text-zinc-100">
      {/* Compact Top App Bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-8 border-b border-zinc-200/80 bg-[#F5F6F7]/95 px-4 backdrop-blur-xs sm:px-6 dark:border-zinc-800/80 dark:bg-[#09090B]/95">
        <div className="flex items-center shrink-0">
          <a
            href="#home"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('home');
            }}
            className="font-display text-sm font-semibold tracking-[0.16em] text-zinc-800 whitespace-nowrap shrink-0 dark:text-zinc-100"
          >
            NET<span className="text-red-600 dark:text-red-500">CUSTOM</span>
          </a>
        </div>

        {/* Desktop Nav Links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-xs font-semibold tracking-[0.12em]"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`border-b-2 py-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-red-600 text-red-600 dark:border-red-500 dark:text-red-400'
                    : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Right Theme Action Tile (mirrors top-right badge tile from screenshot) */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setDarkMode(!darkMode)}
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 bg-white text-red-600 shadow-xs transition-colors hover:bg-red-50 dark:border-zinc-800 dark:bg-[#141418] dark:text-red-400 dark:hover:bg-zinc-800"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* Main Content Area (bottom padding reserves room for mobile bottom tab bar) */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-24 sm:px-6 md:pb-10">
        {activeTab === 'home' && (
          <HomeTunnelDeck
            profile={activeProfile}
            session={session}
            pinging={pinging}
            onToggleConnect={handleToggleConnect}
            onPing={handlePing}
            onOpenConfigs={() => setActiveTab('configs')}
            onOpenLogs={() => setActiveTab('logs')}
            onOpenAi={() => setActiveTab('more')}
            onSendTunnelRequest={handleSendTunnelRequest}
          />
        )}

        {activeTab === 'configs' && (
          <ConfigsManagerView
            profiles={profiles}
            activeProfile={activeProfile}
            onSelectProfile={(p) => {
              setActiveProfile(p);
              showToast(`Selected "${p.name}"`);
            }}
            onUpdateActiveProfile={setActiveProfile}
            onCreateProfile={handleCreateProfile}
            onDeleteProfile={handleDeleteProfile}
            onSaveProfile={handleSaveProfile}
            onImportProfile={handleImportProfile}
          />
        )}

        {activeTab === 'logs' && (
          <LogsConsoleView
            activeProfile={activeProfile}
            session={session}
            onClearLogs={() =>
              setSession((prev) => ({
                ...prev,
                logs: [],
                rawResponse: '',
                statusLine: null,
                headers: {},
              }))
            }
            onApplyProfilePatch={handleApplyProfilePatch}
          />
        )}

        {activeTab === 'more' && (
          <MoreToolsView
            activeProfile={activeProfile}
            session={session}
            darkMode={darkMode}
            onToggleDarkMode={() => setDarkMode(!darkMode)}
            onSendToInjector={handleSendToInjector}
            onImportProfile={handleImportProfile}
            onApplyProfilePatch={handleApplyProfilePatch}
          />
        )}
      </main>

      {/* Fixed Mobile Bottom Navigation Bar (HOME | CONFIGS | LOGS | MORE) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="fixed inset-x-0 bottom-0 z-40 grid h-16 grid-cols-4 items-center border-t border-zinc-200 bg-white/95 px-2 backdrop-blur-md md:hidden dark:border-zinc-800 dark:bg-[#0E0E12]/95"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className="flex min-h-[44px] flex-col items-center justify-center gap-1"
            >
              <span
                className={`flex h-7 w-14 items-center justify-center rounded-full transition-colors ${
                  active
                    ? 'bg-red-100 text-red-700 dark:bg-red-950/80 dark:text-red-400'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" />
              </span>
              <span
                className={`text-[10px] font-semibold tracking-[0.06em] ${
                  active
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-20 right-4 z-50 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-xs font-medium text-zinc-900 shadow-lg md:bottom-5 dark:border-red-900/50 dark:bg-[#141418] dark:text-zinc-100"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
