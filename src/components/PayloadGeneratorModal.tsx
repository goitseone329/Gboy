import { useState } from 'react';
import { X, Wand2 } from 'lucide-react';
import { buildGeneratedPayload, type GeneratorOptions } from '../utils/payload';

interface PayloadGeneratorModalProps {
  open: boolean;
  defaultHost: string;
  onClose: () => void;
  onApply: (payload: string) => void;
}

export function PayloadGeneratorModal({
  open,
  defaultHost,
  onClose,
  onApply,
}: PayloadGeneratorModalProps) {
  const [opts, setOpts] = useState<GeneratorOptions>({
    injectHost: defaultHost || 'cloudflare.com',
    method: 'GET',
    injectionType: 'normal',
    onlineHost: true,
    forwardHost: false,
    keepAlive: true,
    userAgent: true,
    websocketUpgrade: false,
    dualConnect: false,
    splitMode: 'none',
  });

  if (!open) return null;

  const generated = buildGeneratedPayload(opts);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payload-gen-title"
    >
      <div className="w-full max-w-2xl rounded-xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#121216]">
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
          <div>
            <h2
              id="payload-gen-title"
              className="text-base font-semibold text-zinc-900 dark:text-zinc-100"
            >
              Payload Generator
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Build standard HTTP injection headers with split and upgrade directives.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            aria-label="Close payload generator"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 px-6 py-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                URL / Bug Host
              </label>
              <input
                type="text"
                value={opts.injectHost}
                onChange={(e) => setOpts({ ...opts, injectHost: e.target.value })}
                placeholder="cloudflare.com"
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Request Method
              </label>
              <select
                value={opts.method}
                onChange={(e) =>
                  setOpts({
                    ...opts,
                    method: e.target.value as GeneratorOptions['method'],
                  })
                }
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              >
                <option value="GET">GET</option>
                <option value="CONNECT">CONNECT</option>
                <option value="HEAD">HEAD</option>
                <option value="POST">POST</option>
                <option value="PUT">PUT</option>
                <option value="OPTIONS">OPTIONS</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Injection Method
              </label>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-[#09090B]">
                {(
                  [
                    ['normal', 'Normal'],
                    ['front_inject', 'Front Inject'],
                    ['back_inject', 'Back Inject'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setOpts({ ...opts, injectionType: value })}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      opts.injectionType === value
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-red-600/20 dark:text-red-300'
                        : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Packet Split Mode
              </label>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-[#09090B]">
                {(
                  [
                    ['none', 'None'],
                    ['split', 'Split'],
                    ['delay_split', 'Delay Split'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setOpts({ ...opts, splitMode: value })}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      opts.splitMode === value
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-red-600/20 dark:text-red-300'
                        : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <span className="mb-2 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Extra Headers &amp; Directives
            </span>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {(
                [
                  ['onlineHost', 'X-Online-Host'],
                  ['forwardHost', 'X-Forward-Host'],
                  ['keepAlive', 'Keep-Alive'],
                  ['userAgent', 'User-Agent'],
                  ['websocketUpgrade', 'WebSocket Upgrade'],
                  ['dualConnect', 'Dual Connect'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/50"
                >
                  <input
                    type="checkbox"
                    checked={opts[key]}
                    onChange={(e) => setOpts({ ...opts, [key]: e.target.checked })}
                    className="h-3.5 w-3.5 rounded border-zinc-300 accent-red-600 dark:border-zinc-700"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Generated Template Preview
            </span>
            <pre className="max-h-28 overflow-x-auto overflow-y-auto rounded-lg border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all text-zinc-800 dark:border-zinc-800 dark:bg-[#09090B] dark:text-red-300">
              {generated}
            </pre>
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-zinc-200 px-6 py-4 dark:border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-300 px-4 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onApply(generated);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-xs shadow-red-600/20 transition-colors hover:bg-red-500 whitespace-nowrap shrink-0"
          >
            <Wand2 className="h-3.5 w-3.5" />
            Apply Payload
          </button>
        </div>
      </div>
    </div>
  );
}
