import { useEffect, useState } from 'react';
import { Copy, Check, Download, Smartphone, Server } from 'lucide-react';
import { isNativeAndroidRuntime } from '../utils/nativeBridge';

interface KitFile {
  id: string;
  category: 'android' | 'vps';
  label: string;
  path: string;
  content: string;
}

export function NativeDeploymentView() {
  const [files, setFiles] = useState<KitFile[]>([]);
  const [selectedId, setSelectedId] = useState<string>('vpn-service');
  const [category, setCategory] = useState<'android' | 'vps'>('android');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const isNative = isNativeAndroidRuntime();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch('/api/kit-files');
        const data = await resp.json();
        if (!cancelled) {
          if (data.ok && Array.isArray(data.files)) {
            setFiles(data.files as KitFile[]);
          } else {
            setError(data.error || 'Could not load kit files.');
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed loading kit files.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const visibleFiles = files.filter((f) => f.category === category);
  const activeFile =
    visibleFiles.find((f) => f.id === selectedId) ?? visibleFiles[0] ?? null;

  const handleCopy = async () => {
    if (!activeFile) return;
    await navigator.clipboard.writeText(activeFile.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.label;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            Android VpnService &amp; VPS Kit
          </h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Source files to wrap this UI in an Android APK with real tun0 routing and deploy an Xray/Nginx WebSocket server.
          </p>
        </div>

        <span className="font-mono text-xs text-zinc-600 dark:text-zinc-400">
          Runtime: {isNative ? 'Android Native WebView' : 'Web Browser'}
        </span>
      </div>

      {/* Build & Deploy Steps Summary */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121216]">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            <Smartphone className="h-4 w-4 text-red-600 dark:text-red-400" />
            <span>1. Android APK Packaging</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            Run <span className="font-mono">npm run build</span> and copy <span className="font-mono">dist/</span> into Android Studio&apos;s <span className="font-mono">app/src/main/assets/</span>. Add the Kotlin files below and attach your compiled <span className="font-mono">libxray.aar</span> or <span className="font-mono">libbox.aar</span> inside <span className="font-mono">NetCustomVpnService.kt</span>.
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121216]">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            <Server className="h-4 w-4 text-red-600 dark:text-red-400" />
            <span>2. Ubuntu / Debian VPS Setup</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            Upload the 3 files in <span className="font-mono">deploy/</span> to an Ubuntu/Debian VPS pointed at your domain, then run{' '}
            <span className="font-mono">sudo bash setup-vps.sh yourdomain.com</span> to provision Xray VLESS+WS, TLS, and BBR.
          </p>
        </div>
      </div>

      {/* File Explorer & Viewer */}
      <div className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#121216]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-[#09090B]">
              <button
                type="button"
                onClick={() => {
                  setCategory('android');
                  setSelectedId('vpn-service');
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  category === 'android'
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-red-600/20 dark:text-red-300'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400'
                }`}
              >
                Android Kotlin (4)
              </button>
              <button
                type="button"
                onClick={() => {
                  setCategory('vps');
                  setSelectedId('setup-vps');
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  category === 'vps'
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-red-600/20 dark:text-red-300'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400'
                }`}
              >
                VPS Server (3)
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!activeFile}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={!activeFile}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </button>
          </div>
        </div>

        {/* File Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-zinc-200 px-4 py-2 dark:border-zinc-800">
          {visibleFiles.map((f) => {
            const active = activeFile?.id === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setSelectedId(f.id)}
                className={`rounded-lg px-3 py-1.5 font-mono text-xs whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-red-50 font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300'
                    : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <div className="p-4">
          {loading ? (
            <div className="space-y-2 py-6">
              <div className="h-4 w-2/3 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
              <div className="h-4 w-5/6 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          ) : activeFile ? (
            <div>
              <div className="mb-2 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                {activeFile.path}
              </div>
              <pre className="max-h-[420px] overflow-auto rounded-xl border border-zinc-200 bg-zinc-50 p-4 font-mono text-xs leading-relaxed text-zinc-900 dark:border-zinc-800 dark:bg-[#09090B] dark:text-zinc-200">
                {activeFile.content}
              </pre>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
