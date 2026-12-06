import { useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Wand2,
  Upload,
  Check,
  Lock,
  Eye,
  EyeOff,
  Code2,
  Sparkles,
  Loader2,
  AlertCircle,
  Download,
  FilePlus2,
} from 'lucide-react';
import type { AiGeneratedConfig, TunnelMode, TunnelProfile } from '../types/network';
import {
  PAYLOAD_MACROS,
  decodeProxyShareUri,
  downloadNetCustomFile,
  importProfileBundle,
  parseNetCustomJson,
  previewCompiledPayload,
} from '../utils/payload';
import { PayloadGeneratorModal } from './PayloadGeneratorModal';

interface ConfigsManagerViewProps {
  profiles: TunnelProfile[];
  activeProfile: TunnelProfile;
  onSelectProfile: (profile: TunnelProfile) => void;
  onUpdateActiveProfile: (updated: TunnelProfile) => void;
  onCreateProfile: () => void;
  onDeleteProfile: (id: string) => void;
  onSaveProfile: () => void;
  onImportProfile: (imported: TunnelProfile) => void;
}

const MODE_OPTIONS: { id: TunnelMode; label: string }[] = [
  { id: 'ssh_payload', label: 'SSH + Payload' },
  { id: 'ssl_sni', label: 'SSL / TLS (SNI)' },
  { id: 'ws_ssl', label: 'WebSocket + SSL' },
  { id: 'slowdns', label: 'SlowDNS (DNSTT)' },
  { id: 'v2ray', label: 'V2Ray / Xray' },
];

export function ConfigsManagerView({
  profiles,
  activeProfile,
  onSelectProfile,
  onUpdateActiveProfile,
  onCreateProfile,
  onDeleteProfile,
  onSaveProfile,
  onImportProfile,
}: ConfigsManagerViewProps) {
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [showWirePreview, setShowWirePreview] = useState(false);
  const [showSshPassword, setShowSshPassword] = useState(false);
  const [showUuid, setShowUuid] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importPassphrase, setImportPassphrase] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSshHost, setNewSshHost] = useState('');
  const [newSshUser, setNewSshUser] = useState('');
  const [newSshPass, setNewSshPass] = useState('');
  const [newSniHost, setNewSniHost] = useState('');
  const [newPort, setNewPort] = useState(443);
  const [newPayload, setNewPayload] = useState(
    'GET / HTTP/1.1[crlf]Host: [host][crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]'
  );
  const [createError, setCreateError] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const netCustomFileRef = useRef<HTMLInputElement>(null);

  const isPayloadLocked = Boolean(activeProfile.lockedFields?.payload);
  const isHostLocked = Boolean(activeProfile.lockedFields?.hostAndSni);
  const isCredsLocked = Boolean(activeProfile.lockedFields?.credentials);

  const insertMacro = (token: string) => {
    if (isPayloadLocked) return;
    const el = textareaRef.current;
    if (!el) {
      onUpdateActiveProfile({
        ...activeProfile,
        payload: activeProfile.payload + token,
      });
      return;
    }
    const start = el.selectionStart ?? activeProfile.payload.length;
    const end = el.selectionEnd ?? activeProfile.payload.length;
    const next =
      activeProfile.payload.slice(0, start) +
      token +
      activeProfile.payload.slice(end);
    onUpdateActiveProfile({ ...activeProfile, payload: next });
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + token.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const handleImportSubmit = async () => {
    const raw = importText.trim();
    if (!raw) return;
    setImportError(null);
    try {
      if (
        raw.startsWith('vmess://') ||
        raw.startsWith('vless://') ||
        raw.startsWith('trojan://') ||
        raw.startsWith('ss://')
      ) {
        const decoded = decodeProxyShareUri(raw);
        const wsPayload =
          decoded.network === 'ws'
            ? `GET ${decoded.path || '/'} HTTP/1.1[crlf]Host: ${decoded.hostHeader || decoded.address}[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf][crlf]`
            : `HEAD / HTTP/1.1[crlf]Host: ${decoded.hostHeader || decoded.address}[crlf]Connection: close[crlf][crlf]`;

        const netType: TunnelProfile['v2rayNetwork'] =
          decoded.network === 'grpc' || decoded.network === 'h2' || decoded.network === 'tcp'
            ? decoded.network
            : 'ws';

        onImportProfile({
          id: `uri-${Date.now()}`,
          name: decoded.remarks || `${decoded.scheme.toUpperCase()} Node`,
          mode: 'v2ray',
          targetHost: decoded.address,
          targetPort: decoded.port,
          proxyHost: '',
          proxyPort: 8080,
          sniHost: decoded.sni || decoded.address,
          usePayload: decoded.network === 'ws',
          useTls: decoded.tls,
          useProxy: false,
          keepAlive: true,
          splitDelayMs: 120,
          timeoutMs: 6000,
          payload: wsPayload,
          v2rayUuid: decoded.idOrPassword,
          v2rayNetwork: netType,
          v2rayPath: decoded.path || '/',
          v2rayHostHeader: decoded.hostHeader || decoded.address,
          v2raySecurity: decoded.tls ? 'tls' : 'none',
          notes: `Imported from ${decoded.scheme}:// URI`,
        });
      } else if (raw.startsWith('{')) {
        const imported = parseNetCustomJson(raw);
        onImportProfile(imported);
      } else {
        const imported = await importProfileBundle(raw, importPassphrase);
        onImportProfile(imported);
      }
      setImportText('');
      setImportPassphrase('');
      setImportOpen(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed.');
    }
  };

  const handleDirectFileImport = async (file: File | null) => {
    if (!file) return;
    setImportError(null);
    try {
      const content = await file.text();
      const trimmed = content.trim();
      if (trimmed.startsWith('{')) {
        const imported = parseNetCustomJson(trimmed);
        onImportProfile(imported);
        setImportOpen(false);
        return;
      }
      if (trimmed.startsWith('ncfg://')) {
        try {
          const imported = await importProfileBundle(trimmed, importPassphrase);
          onImportProfile(imported);
          setImportOpen(false);
          return;
        } catch (err) {
          setImportText(trimmed);
          setImportOpen(true);
          setCreateOpen(false);
          setAiOpen(false);
          setImportError(err instanceof Error ? err.message : 'Enter passphrase to unlock.');
          return;
        }
      }
      setImportText(trimmed);
      setImportOpen(true);
    } catch (err) {
      setImportOpen(true);
      setImportError(err instanceof Error ? err.message : 'Failed to load config file.');
    }
  };

  const buildProfileFromCreateForm = (): TunnelProfile | null => {
    const cleanSshHost = newSshHost.trim();
    const cleanSni = newSniHost.trim();
    if (!cleanSshHost && !cleanSni) {
      setCreateError('Please enter an SSH host or SNI host.');
      return null;
    }
    const targetHost = cleanSshHost || cleanSni;
    const sniHost = cleanSni || targetHost;
    const cleanPort =
      Number.isInteger(Number(newPort)) && Number(newPort) >= 1 && Number(newPort) <= 65535
        ? Number(newPort)
        : 443;
    const cleanPayload = newPayload.trim();
    const useTls = cleanPort === 443 || Boolean(cleanSni);
    const usePayload = cleanPayload.length > 0;

    setCreateError(null);
    return {
      id: `netcustom-${Date.now()}`,
      name: newName.trim() || `${targetHost} (${cleanPort})`,
      mode: useTls && usePayload ? 'ws_ssl' : useTls ? 'ssl_sni' : 'ssh_payload',
      targetHost,
      targetPort: cleanPort,
      proxyHost: '',
      proxyPort: 8080,
      sniHost,
      usePayload,
      useTls,
      useProxy: false,
      keepAlive: true,
      splitDelayMs: 120,
      timeoutMs: 6000,
      payload:
        cleanPayload ||
        'GET / HTTP/1.1[crlf]Host: [host][crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]',
      sshUsername: newSshUser.trim() || undefined,
      sshPassword: newSshPass || undefined,
      notes: 'Created with NetCustom Config Builder',
    };
  };

  const handleExportCreatedNetCustom = () => {
    const profile = buildProfileFromCreateForm();
    if (!profile) return;
    downloadNetCustomFile(profile);
  };

  const handleSaveCreatedProfile = () => {
    const profile = buildProfileFromCreateForm();
    if (!profile) return;
    onImportProfile(profile);
    setCreateOpen(false);
    setNewName('');
    setNewSshHost('');
    setNewSshUser('');
    setNewSshPass('');
    setNewSniHost('');
    setNewPort(443);
  };

  const compiledWire = previewCompiledPayload(
    activeProfile.payload,
    activeProfile.targetHost,
    activeProfile.targetPort
  );

  const handleAiBuild = async () => {
    const prompt = aiPrompt.trim();
    if (!prompt || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const resp = await fetch('/api/ai/generate-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, currentProfile: activeProfile }),
      });
      const data = await resp.json();
      if (!data.ok) {
        setAiError(data.error || 'AI generation failed.');
        return;
      }
      const cfg = data.config as AiGeneratedConfig;
      onUpdateActiveProfile({
        ...activeProfile,
        name: cfg.name || activeProfile.name,
        mode: cfg.mode,
        targetHost: cfg.targetHost,
        targetPort: cfg.targetPort,
        sniHost: cfg.sniHost,
        proxyHost: cfg.proxyHost,
        proxyPort: cfg.proxyPort,
        useTls: cfg.useTls,
        usePayload: cfg.usePayload,
        useProxy: cfg.useProxy,
        payload: cfg.payload,
        sshUsername: cfg.sshUsername || activeProfile.sshUsername,
        sshPassword: cfg.sshPassword || activeProfile.sshPassword,
        v2rayUuid: cfg.v2rayUuid || activeProfile.v2rayUuid,
        v2rayNetwork: cfg.v2rayNetwork || activeProfile.v2rayNetwork,
        v2rayPath: cfg.v2rayPath || activeProfile.v2rayPath,
        v2rayHostHeader: cfg.v2rayHostHeader || activeProfile.v2rayHostHeader,
        slowDnsNameserver: cfg.slowDnsNameserver || activeProfile.slowDnsNameserver,
        slowDnsPubKey: cfg.slowDnsPubKey || activeProfile.slowDnsPubKey,
        slowDnsResolver: cfg.slowDnsResolver || activeProfile.slowDnsResolver,
        notes: cfg.notes || activeProfile.notes,
      });
      setAiPrompt('');
      setAiOpen(false);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI generation error.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Saved Configurations List */}
      <div className="flex flex-col gap-4 lg:col-span-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Configurations
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCreateOpen(!createOpen);
                setImportOpen(false);
                setAiOpen(false);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-500 whitespace-nowrap shrink-0"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              Create Config
            </button>
            <button
              type="button"
              onClick={() => netCustomFileRef.current?.click()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <Upload className="h-3.5 w-3.5" />
              Import Config
            </button>
            <input
              ref={netCustomFileRef}
              type="file"
              accept=".netcustom,.json,.ncfg,.txt"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                void handleDirectFileImport(file);
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => {
                setImportOpen(!importOpen);
                setCreateOpen(false);
                setAiOpen(false);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Paste URI
            </button>
            <button
              type="button"
              onClick={() => {
                setAiOpen(!aiOpen);
                setCreateOpen(false);
                setImportOpen(false);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 whitespace-nowrap shrink-0 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Build
            </button>
            <button
              type="button"
              onClick={onCreateProfile}
              aria-label="Quick new blank config"
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>
          </div>
        </div>

        {createOpen && (
          <div className="space-y-3 rounded-2xl border border-red-200 bg-white p-4 shadow-xs dark:border-red-900/50 dark:bg-[#121216]">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <FilePlus2 className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                Create Config (.netcustom)
              </span>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="text-xs text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  Config Name (optional)
                </label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., SG SSHOcean 443"
                  className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  SSH Host
                </label>
                <input
                  type="text"
                  value={newSshHost}
                  onChange={(e) => setNewSshHost(e.target.value)}
                  placeholder="sg1.sshocean.net"
                  className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  SSH Username
                </label>
                <input
                  type="text"
                  value={newSshUser}
                  onChange={(e) => setNewSshUser(e.target.value)}
                  placeholder="sshocean-user"
                  className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  SSH Password
                </label>
                <input
                  type="password"
                  value={newSshPass}
                  onChange={(e) => setNewSshPass(e.target.value)}
                  placeholder="Password"
                  className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  SNI Host
                </label>
                <input
                  type="text"
                  value={newSniHost}
                  onChange={(e) => setNewSniHost(e.target.value)}
                  placeholder="cloudflare.com or bug.example.com"
                  className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  Port
                </label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={newPort}
                  onChange={(e) => setNewPort(Number(e.target.value) || 443)}
                  className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs tabular-nums text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Payload String
              </label>
              <textarea
                value={newPayload}
                onChange={(e) => setNewPayload(e.target.value)}
                rows={3}
                spellCheck={false}
                placeholder="GET / HTTP/1.1[crlf]Host: [host][crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]"
                className="w-full rounded-xl border border-zinc-300 bg-zinc-50 p-2.5 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              />
            </div>

            {createError && (
              <p className="text-xs text-red-600 dark:text-red-400">{createError}</p>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleExportCreatedNetCustom}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-500 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export .netcustom
              </button>
              <button
                type="button"
                onClick={handleSaveCreatedProfile}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Check className="h-3.5 w-3.5" />
                Save &amp; Use
              </button>
            </div>
          </div>
        )}

        {aiOpen && (
          <div className="space-y-3 rounded-2xl border border-red-200 bg-white p-4 dark:border-red-900/50 dark:bg-[#121216]">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <Sparkles className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                AI Config &amp; SSHOcean Parser
              </span>
              <button
                type="button"
                onClick={() => setAiOpen(false)}
                className="text-xs text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                Close
              </button>
            </div>
            <textarea
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              rows={3}
              placeholder="Paste SSHOcean/Kofnet account info or describe what you want (e.g., WebSocket TLS payload for sg1.sshocean.net:443 with SNI cloudflare.com)"
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 p-2.5 text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
            {aiError && (
              <div className="flex items-start gap-1.5 text-xs text-red-600 dark:text-red-400">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{aiError}</span>
              </div>
            )}
            <button
              type="button"
              onClick={handleAiBuild}
              disabled={!aiPrompt.trim() || aiLoading}
              className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
            >
              {aiLoading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Generating &amp; Filling Editor...
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  Generate &amp; Fill Active Config
                </>
              )}
            </button>
          </div>
        )}

        {importOpen && (
          <div className="space-y-3 rounded-2xl border border-red-200 bg-white p-4 dark:border-red-900/50 dark:bg-[#121216]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                Paste .netcustom JSON, .ncfg, or Share URI
              </span>
              <label className="cursor-pointer text-xs font-medium text-red-600 hover:text-red-500 dark:text-red-400">
                Choose File
                <input
                  type="file"
                  accept=".netcustom,.ncfg,.txt,.json"
                  onChange={async (e) => {
                    const f = e.target.files?.[0] ?? null;
                    await handleDirectFileImport(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            </div>
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={3}
              spellCheck={false}
              placeholder="Paste .netcustom JSON, ncfg://..., vmess://..., vless://..., trojan://..., or ss://..."
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 p-2.5 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
            <div className="flex gap-2">
              <input
                type="password"
                value={importPassphrase}
                onChange={(e) => setImportPassphrase(e.target.value)}
                placeholder="Passphrase (if encrypted)"
                className="min-w-0 flex-1 rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              />
              <button
                type="button"
                onClick={handleImportSubmit}
                disabled={!importText.trim()}
                className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                Import
              </button>
            </div>
            {importError && (
              <p className="text-xs text-red-600 dark:text-red-400">{importError}</p>
            )}
          </div>
        )}

        <div className="space-y-2.5">
          {profiles.map((p) => {
            const active = p.id === activeProfile.id;
            return (
              <div
                key={p.id}
                className={`flex items-center justify-between gap-3 rounded-2xl border p-3.5 transition-colors ${
                  active
                    ? 'border-red-500 bg-red-50/60 dark:border-red-500/80 dark:bg-red-950/30'
                    : 'border-zinc-200 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-[#121216] dark:hover:border-zinc-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectProfile(p)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {p.name}
                    </span>
                    {active && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="truncate font-mono">
                      {p.lockedFields?.hostAndSni
                        ? '••••••••••••'
                        : `${p.targetHost}:${p.targetPort}`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{p.mode === 'v2ray' ? 'V2Ray' : p.mode === 'slowdns' ? 'SlowDNS' : p.useTls ? 'TLS' : 'TCP'}</span>
                  </div>
                </button>

                {profiles.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteProfile(p.id)}
                    aria-label={`Delete ${p.name}`}
                    className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Right: Active Configuration Editor */}
      <div className="flex flex-col gap-5 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs lg:col-span-7 dark:border-zinc-800 dark:bg-[#121216]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 pb-3.5 dark:border-zinc-800">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Edit Active Configuration
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Configure server, credentials, transport, and HTTP payload for SSHOcean / Kofnet / VPS accounts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadNetCustomFile(activeProfile)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <Download className="h-3.5 w-3.5" />
              Export .netcustom
            </button>
            <button
              type="button"
              onClick={onSaveProfile}
              className="min-h-[40px] rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-500 whitespace-nowrap shrink-0"
            >
              Save Changes
            </button>
          </div>
        </div>

        {/* Name & Mode */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Configuration Name
            </label>
            <input
              type="text"
              value={activeProfile.name}
              onChange={(e) =>
                onUpdateActiveProfile({ ...activeProfile, name: e.target.value })
              }
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Tunnel Mode
            </label>
            <select
              value={activeProfile.mode}
              onChange={(e) => {
                const mode = e.target.value as TunnelMode;
                onUpdateActiveProfile({
                  ...activeProfile,
                  mode,
                  useTls:
                    mode === 'ssl_sni' || mode === 'ws_ssl'
                      ? true
                      : mode === 'ssh_payload'
                        ? false
                        : activeProfile.useTls,
                });
              }}
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            >
              {MODE_OPTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Server Host & Port */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-4">
          <div className="sm:col-span-3">
            <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-zinc-600 dark:text-zinc-400">
              <span>Server Host / IP</span>
              {isHostLocked && (
                <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                  <Lock className="h-3 w-3" />
                  Locked
                </span>
              )}
            </label>
            <input
              type="text"
              disabled={isHostLocked}
              value={isHostLocked ? '••••••••••••' : activeProfile.targetHost}
              onChange={(e) =>
                onUpdateActiveProfile({ ...activeProfile, targetHost: e.target.value })
              }
              placeholder="sg1.sshocean.net"
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Port
            </label>
            <input
              type="number"
              min={1}
              max={65535}
              disabled={isHostLocked}
              value={activeProfile.targetPort}
              onChange={(e) =>
                onUpdateActiveProfile({
                  ...activeProfile,
                  targetPort: Number(e.target.value) || 80,
                })
              }
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs tabular-nums text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
          </div>
        </div>

        {/* SNI + Flags */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              SNI / Bug Hostname
            </label>
            <input
              type="text"
              disabled={!activeProfile.useTls || isHostLocked}
              value={isHostLocked ? '••••••••••••' : activeProfile.sniHost}
              onChange={(e) =>
                onUpdateActiveProfile({ ...activeProfile, sniHost: e.target.value })
              }
              placeholder="cloudflare.com"
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
          </div>

          <div className="grid grid-cols-3 gap-2 pt-5">
            <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-200 px-2.5 py-2 text-xs text-zinc-700 dark:border-zinc-800 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={activeProfile.useTls}
                onChange={(e) =>
                  onUpdateActiveProfile({
                    ...activeProfile,
                    useTls: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 accent-red-600"
              />
              <span>TLS</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-200 px-2.5 py-2 text-xs text-zinc-700 dark:border-zinc-800 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={activeProfile.usePayload}
                onChange={(e) =>
                  onUpdateActiveProfile({
                    ...activeProfile,
                    usePayload: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 accent-red-600"
              />
              <span>Payload</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-200 px-2.5 py-2 text-xs text-zinc-700 dark:border-zinc-800 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={activeProfile.useProxy}
                onChange={(e) =>
                  onUpdateActiveProfile({
                    ...activeProfile,
                    useProxy: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 accent-red-600"
              />
              <span>Proxy</span>
            </label>
          </div>
        </div>

        {/* Mode-Specific Account & Transport Fields */}
        {activeProfile.mode === 'v2ray' ? (
          <div className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-[#09090B]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                V2Ray / Xray Account &amp; Transport
              </span>
              {isCredsLocked && (
                <span className="inline-flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
                  <Lock className="h-3 w-3" />
                  Credentials Locked
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  UUID / Trojan Password
                </label>
                <div className="flex gap-2">
                  <input
                    type={showUuid && !isCredsLocked ? 'text' : 'password'}
                    disabled={isCredsLocked}
                    value={
                      isCredsLocked
                        ? '••••••••••••••••••••••••'
                        : activeProfile.v2rayUuid ?? ''
                    }
                    onChange={(e) =>
                      onUpdateActiveProfile({
                        ...activeProfile,
                        v2rayUuid: e.target.value,
                      })
                    }
                    placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    className="min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
                  />
                  <button
                    type="button"
                    disabled={isCredsLocked}
                    onClick={() => setShowUuid(!showUuid)}
                    aria-label="Toggle UUID visibility"
                    className="rounded-xl border border-zinc-300 bg-white px-3 text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-300"
                  >
                    {showUuid ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  Network Transport
                </label>
                <select
                  value={activeProfile.v2rayNetwork ?? 'ws'}
                  onChange={(e) =>
                    onUpdateActiveProfile({
                      ...activeProfile,
                      v2rayNetwork: e.target.value as TunnelProfile['v2rayNetwork'],
                    })
                  }
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
                >
                  <option value="ws">ws (WebSocket)</option>
                  <option value="tcp">tcp</option>
                  <option value="grpc">grpc</option>
                  <option value="h2">h2 (HTTP/2)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  Security
                </label>
                <select
                  value={activeProfile.v2raySecurity ?? (activeProfile.useTls ? 'tls' : 'none')}
                  onChange={(e) => {
                    const sec = e.target.value as TunnelProfile['v2raySecurity'];
                    onUpdateActiveProfile({
                      ...activeProfile,
                      v2raySecurity: sec,
                      useTls: sec === 'tls' || sec === 'reality',
                    });
                  }}
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
                >
                  <option value="tls">tls</option>
                  <option value="none">none</option>
                  <option value="reality">reality</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  WS Path / ServiceName
                </label>
                <input
                  type="text"
                  disabled={isHostLocked}
                  value={isHostLocked ? '••••••' : activeProfile.v2rayPath ?? '/ws'}
                  onChange={(e) =>
                    onUpdateActiveProfile({
                      ...activeProfile,
                      v2rayPath: e.target.value,
                    })
                  }
                  placeholder="/ws"
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  WebSocket Host Header
                </label>
                <input
                  type="text"
                  disabled={isHostLocked}
                  value={
                    isHostLocked ? '••••••••••••' : activeProfile.v2rayHostHeader ?? ''
                  }
                  onChange={(e) =>
                    onUpdateActiveProfile({
                      ...activeProfile,
                      v2rayHostHeader: e.target.value,
                    })
                  }
                  placeholder="cdn.example.com"
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-[#09090B]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {activeProfile.mode === 'slowdns'
                  ? 'SlowDNS (DNSTT) & SSH Credentials'
                  : 'SSH Account Credentials'}
              </span>
              {isCredsLocked && (
                <span className="inline-flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
                  <Lock className="h-3 w-3" />
                  Credentials Locked
                </span>
              )}
            </div>

            {activeProfile.mode === 'slowdns' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Nameserver (NS)
                  </label>
                  <input
                    type="text"
                    disabled={isHostLocked}
                    value={
                      isHostLocked
                        ? '••••••••••••'
                        : activeProfile.slowDnsNameserver ?? ''
                    }
                    onChange={(e) =>
                      onUpdateActiveProfile({
                        ...activeProfile,
                        slowDnsNameserver: e.target.value,
                      })
                    }
                    placeholder="ns1.example.com"
                    className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    DNSTT Public Key
                  </label>
                  <input
                    type="text"
                    disabled={isCredsLocked}
                    value={
                      isCredsLocked ? '••••••••••••' : activeProfile.slowDnsPubKey ?? ''
                    }
                    onChange={(e) =>
                      onUpdateActiveProfile({
                        ...activeProfile,
                        slowDnsPubKey: e.target.value,
                      })
                    }
                    placeholder="Hex public key"
                    className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    DNS Resolver IP
                  </label>
                  <input
                    type="text"
                    value={activeProfile.slowDnsResolver ?? '1.1.1.1'}
                    onChange={(e) =>
                      onUpdateActiveProfile({
                        ...activeProfile,
                        slowDnsResolver: e.target.value,
                      })
                    }
                    placeholder="1.1.1.1"
                    className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  SSH Username
                </label>
                <input
                  type="text"
                  disabled={isCredsLocked}
                  value={
                    isCredsLocked ? '••••••••' : activeProfile.sshUsername ?? ''
                  }
                  onChange={(e) =>
                    onUpdateActiveProfile({
                      ...activeProfile,
                      sshUsername: e.target.value,
                    })
                  }
                  placeholder="sshocean-user"
                  className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  SSH Password
                </label>
                <div className="flex gap-2">
                  <input
                    type={showSshPassword && !isCredsLocked ? 'text' : 'password'}
                    disabled={isCredsLocked}
                    value={
                      isCredsLocked ? '••••••••' : activeProfile.sshPassword ?? ''
                    }
                    onChange={(e) =>
                      onUpdateActiveProfile({
                        ...activeProfile,
                        sshPassword: e.target.value,
                      })
                    }
                    placeholder="Password"
                    className="min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
                  />
                  <button
                    type="button"
                    disabled={isCredsLocked}
                    onClick={() => setShowSshPassword(!showSshPassword)}
                    aria-label="Toggle SSH password visibility"
                    className="rounded-xl border border-zinc-300 bg-white px-3 text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-300"
                  >
                    {showSshPassword ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* HTTP Proxy / Remote Relay */}
        {activeProfile.useProxy && (
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 sm:grid-cols-4 dark:border-zinc-800 dark:bg-[#09090B]">
            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Remote Proxy Host
              </label>
              <input
                type="text"
                disabled={isHostLocked}
                value={isHostLocked ? '••••••••••••' : activeProfile.proxyHost}
                onChange={(e) =>
                  onUpdateActiveProfile({ ...activeProfile, proxyHost: e.target.value })
                }
                placeholder="proxy.example.com"
                className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Proxy Port
              </label>
              <input
                type="number"
                min={1}
                max={65535}
                disabled={isHostLocked}
                value={activeProfile.proxyPort}
                onChange={(e) =>
                  onUpdateActiveProfile({
                    ...activeProfile,
                    proxyPort: Number(e.target.value) || 8080,
                  })
                }
                className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs tabular-nums text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-60 dark:border-zinc-700 dark:bg-[#121216] dark:text-zinc-100"
              />
            </div>
          </div>
        )}

        {/* Custom Payload Section */}
        <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              HTTP Injection Payload
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowWirePreview(!showWirePreview)}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                {showWirePreview ? (
                  <>
                    <Code2 className="h-3.5 w-3.5" />
                    Template
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    Preview
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={isPayloadLocked}
                onClick={() => setGeneratorOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
              >
                <Wand2 className="h-3.5 w-3.5" />
                Generator
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PAYLOAD_MACROS.map((macro) => (
              <button
                key={macro.token}
                type="button"
                disabled={isPayloadLocked || !activeProfile.usePayload}
                onClick={() => insertMacro(macro.token)}
                className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 font-mono text-[11px] text-zinc-700 hover:border-red-400 hover:text-red-600 disabled:opacity-40 dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-300"
              >
                {macro.token}
              </button>
            ))}
          </div>

          {showWirePreview ? (
            <pre className="min-h-[110px] overflow-auto rounded-xl border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs whitespace-pre-wrap break-all text-zinc-800 dark:border-zinc-800 dark:bg-[#09090B] dark:text-red-300">
              {isPayloadLocked ? '[Payload locked]' : compiledWire}
            </pre>
          ) : (
            <textarea
              ref={textareaRef}
              disabled={isPayloadLocked || !activeProfile.usePayload}
              value={
                isPayloadLocked
                  ? '••••••••••••••••••••••••••••••••••••'
                  : activeProfile.payload
              }
              onChange={(e) =>
                onUpdateActiveProfile({ ...activeProfile, payload: e.target.value })
              }
              rows={4}
              spellCheck={false}
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 p-3 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
          )}
        </div>

        {/* Notes & Expiry */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Config Notes / Author Banner
            </label>
            <input
              type="text"
              value={activeProfile.notes}
              onChange={(e) =>
                onUpdateActiveProfile({ ...activeProfile, notes: e.target.value })
              }
              placeholder="e.g., Valid 7 days · SG Server"
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Expiry Date
            </label>
            <input
              type="date"
              value={activeProfile.expiresAt ?? ''}
              onChange={(e) =>
                onUpdateActiveProfile({
                  ...activeProfile,
                  expiresAt: e.target.value || undefined,
                })
              }
              className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
            />
          </div>
        </div>
      </div>

      <PayloadGeneratorModal
        open={generatorOpen}
        defaultHost={activeProfile.sniHost || activeProfile.targetHost}
        onClose={() => setGeneratorOpen(false)}
        onApply={(generated) =>
          onUpdateActiveProfile({
            ...activeProfile,
            payload: generated,
            usePayload: true,
          })
        }
      />
    </div>
  );
}
