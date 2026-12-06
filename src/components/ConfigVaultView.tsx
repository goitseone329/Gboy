import { useState } from 'react';
import { Lock, Unlock, Copy, Check, Download, Upload, ArrowUpRight } from 'lucide-react';
import type { DecodedProxyUri, TunnelProfile } from '../types/network';
import {
  decodeProxyShareUri,
  downloadNetCustomFile,
  exportProfileBundle,
  importProfileBundle,
  parseNetCustomJson,
} from '../utils/payload';

interface ConfigVaultViewProps {
  activeProfile: TunnelProfile;
  onImportProfile: (profile: TunnelProfile) => void;
}

export function ConfigVaultView({
  activeProfile,
  onImportProfile,
}: ConfigVaultViewProps) {
  // Export & Lock state
  const [lockPayload, setLockPayload] = useState(false);
  const [lockHostAndSni, setLockHostAndSni] = useState(false);
  const [lockCredentials, setLockCredentials] = useState(false);
  const [expiresAt, setExpiresAt] = useState(activeProfile.expiresAt ?? '');
  const [passphrase, setPassphrase] = useState('');
  const [exportedText, setExportedText] = useState('');
  const [copiedExport, setCopiedExport] = useState(false);

  // Import / URI Decoder state
  const [importInput, setImportInput] = useState('');
  const [importPassphrase, setImportPassphrase] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [decodedUri, setDecodedUri] = useState<DecodedProxyUri | null>(null);

  const handleExport = async () => {
    const profileToExport: TunnelProfile = {
      ...activeProfile,
      lockedFields: {
        payload: lockPayload,
        hostAndSni: lockHostAndSni,
        credentials: lockCredentials,
      },
      expiresAt: expiresAt.trim() || activeProfile.expiresAt || undefined,
    };
    const bundle = await exportProfileBundle(profileToExport, passphrase);
    setExportedText(bundle);
  };

  const handleDownloadFile = () => {
    if (!exportedText) return;
    const blob = new Blob([exportedText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = activeProfile.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    a.download = `${safeName || 'profile'}.ncfg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyExport = async () => {
    if (!exportedText) return;
    await navigator.clipboard.writeText(exportedText);
    setCopiedExport(true);
    setTimeout(() => setCopiedExport(false), 1800);
  };

  const handleDecodeOrImport = async () => {
    const raw = importInput.trim();
    if (!raw) return;
    setImportError(null);
    setImportSuccess(null);
    setDecodedUri(null);

    try {
      if (
        raw.startsWith('vmess://') ||
        raw.startsWith('vless://') ||
        raw.startsWith('trojan://') ||
        raw.startsWith('ss://')
      ) {
        const decoded = decodeProxyShareUri(raw);
        setDecodedUri(decoded);
        return;
      }

      if (raw.startsWith('{')) {
        const imported = parseNetCustomJson(raw);
        onImportProfile(imported);
        setImportSuccess(`Imported "${imported.name}" into active profile.`);
        return;
      }

      const imported = await importProfileBundle(raw, importPassphrase);
      onImportProfile(imported);
      setImportSuccess(`Imported "${imported.name}" into active profile.`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse config.');
    }
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    setImportInput(text);
  };

  const loadDecodedUriToInjector = () => {
    if (!decodedUri) return;
    const wsPayload =
      decodedUri.network === 'ws'
        ? `GET ${decodedUri.path || '/'} HTTP/1.1[crlf]Host: ${decodedUri.hostHeader || decodedUri.address}[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf][crlf]`
        : `HEAD / HTTP/1.1[crlf]Host: ${decodedUri.hostHeader || decodedUri.address}[crlf]Connection: close[crlf][crlf]`;

    const netType: TunnelProfile['v2rayNetwork'] =
      decodedUri.network === 'grpc' || decodedUri.network === 'h2' || decodedUri.network === 'tcp'
        ? decodedUri.network
        : 'ws';

    onImportProfile({
      id: `uri-${Date.now()}`,
      name: decodedUri.remarks || `${decodedUri.scheme.toUpperCase()} Node`,
      mode: 'v2ray',
      targetHost: decodedUri.address,
      targetPort: decodedUri.port,
      proxyHost: '',
      proxyPort: 8080,
      sniHost: decodedUri.sni || decodedUri.address,
      usePayload: decodedUri.network === 'ws',
      useTls: decodedUri.tls,
      useProxy: false,
      keepAlive: true,
      splitDelayMs: 120,
      timeoutMs: 6000,
      payload: wsPayload,
      v2rayUuid: decodedUri.idOrPassword,
      v2rayNetwork: netType,
      v2rayPath: decodedUri.path || '/',
      v2rayHostHeader: decodedUri.hostHeader || decodedUri.address,
      v2raySecurity: decodedUri.tls ? 'tls' : 'none',
      notes: `Imported from ${decodedUri.scheme}:// share URI (${decodedUri.network.toUpperCase()})`,
    });
    setImportSuccess(`Loaded ${decodedUri.remarks} into active profile.`);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <h1 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
          Configs &amp; URI Decoder
        </h1>
        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
          Export locked AES-GCM encrypted config bundles (.ncfg) or inspect vmess, vless, trojan, and ss share links.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* Left: Export & Lock */}
        <div className="flex flex-col gap-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800/90 dark:bg-[#121216]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-red-500" />
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Export &amp; Lock Active Profile
              </h2>
            </div>
            <span className="truncate text-xs text-zinc-500 dark:text-zinc-400">
              {activeProfile.name}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/40">
              <input
                type="checkbox"
                checked={lockPayload}
                onChange={(e) => setLockPayload(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-zinc-300 accent-red-600"
              />
              <span>Lock Payload</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/40">
              <input
                type="checkbox"
                checked={lockHostAndSni}
                onChange={(e) => setLockHostAndSni(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-zinc-300 accent-red-600"
              />
              <span>Lock Host &amp; SNI</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/40">
              <input
                type="checkbox"
                checked={lockCredentials}
                onChange={(e) => setLockCredentials(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-zinc-300 accent-red-600"
              />
              <span>Lock Credentials</span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Optional Passphrase (AES-256-GCM)
              </label>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Leave blank for open bundle"
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Optional Expiry Date
              </label>
              <input
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleExport}
              className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-xs shadow-red-600/20 transition-colors hover:bg-red-500 whitespace-nowrap shrink-0"
            >
              Generate Bundle
            </button>
            <button
              type="button"
              onClick={handleCopyExport}
              disabled={!exportedText}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-40 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {copiedExport ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy String
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadFile}
              disabled={!exportedText}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-40 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <Download className="h-3.5 w-3.5" />
              Download .ncfg
            </button>
            <button
              type="button"
              onClick={() => downloadNetCustomFile(activeProfile)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <Download className="h-3.5 w-3.5" />
              Download .netcustom
            </button>
          </div>

          {exportedText && (
            <textarea
              readOnly
              value={exportedText}
              rows={5}
              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 p-3 font-mono text-[11px] break-all text-zinc-800 focus:outline-none dark:border-zinc-800 dark:bg-[#09090B] dark:text-red-300"
            />
          )}
        </div>

        {/* Right: Import & URI Decoder */}
        <div className="flex flex-col gap-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800/90 dark:bg-[#121216]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Unlock className="h-4 w-4 text-red-500" />
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Import Config or Decode Share URI
              </h2>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">
              <Upload className="h-3.5 w-3.5" />
              Load .netcustom / .ncfg
              <input
                type="file"
                accept=".netcustom,.ncfg,.txt,.json"
                onChange={(e) => handleFileUpload(e.target.files?.[0] ?? null)}
                className="hidden"
              />
            </label>
          </div>

          <textarea
            value={importInput}
            onChange={(e) => setImportInput(e.target.value)}
            rows={4}
            spellCheck={false}
            placeholder="Paste ncfg://... bundle OR vmess://, vless://, trojan://, ss:// link..."
            className="w-full rounded-lg border border-zinc-300 bg-zinc-50 p-3 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
          />

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Decryption Passphrase (if locked)
              </label>
              <input
                type="password"
                value={importPassphrase}
                onChange={(e) => setImportPassphrase(e.target.value)}
                placeholder="Required only for encrypted .ncfg"
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              />
            </div>
            <button
              type="button"
              onClick={handleDecodeOrImport}
              disabled={!importInput.trim()}
              className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-xs shadow-red-600/20 transition-colors hover:bg-red-500 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              Decode / Import
            </button>
          </div>

          {importError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {importError}
            </div>
          )}

          {importSuccess && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
              {importSuccess}
            </div>
          )}

          {decodedUri && (
            <div className="space-y-3 rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  {decodedUri.scheme.toUpperCase()} · {decodedUri.remarks}
                </span>
                <button
                  type="button"
                  onClick={loadDecodedUriToInjector}
                  className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-500 whitespace-nowrap shrink-0 dark:text-red-400"
                >
                  Load Profile
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="divide-y divide-zinc-100 text-xs dark:divide-zinc-800">
                {[
                  ['Server', `${decodedUri.address}:${decodedUri.port}`],
                  ['Network', decodedUri.network],
                  ['TLS', decodedUri.tls ? 'Enabled' : 'Disabled'],
                  ['SNI', decodedUri.sni || 'None'],
                  ['Host Header', decodedUri.hostHeader || 'None'],
                  ['Path', decodedUri.path || '/'],
                ].map(([k, v]) => (
                  <div key={k} className="grid grid-cols-12 gap-2 py-1.5">
                    <span className="col-span-4 text-zinc-500 dark:text-zinc-400">
                      {k}
                    </span>
                    <span className="col-span-8 break-all font-mono text-zinc-900 dark:text-zinc-100">
                      {v}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
