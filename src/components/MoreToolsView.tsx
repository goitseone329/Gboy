import { useState } from 'react';
import { Sun, Moon } from 'lucide-react';
import type { TunnelProfile, TunnelSessionState } from '../types/network';
import { AiAssistantView } from './AiAssistantView';
import { HostCheckerView } from './HostCheckerView';
import { SslDnsView } from './SslDnsView';
import { ConfigVaultView } from './ConfigVaultView';
import { NativeDeploymentView } from './NativeDeploymentView';

interface MoreToolsViewProps {
  activeProfile: TunnelProfile;
  session: TunnelSessionState;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSendToInjector: (host: string, port: number, useTls: boolean, sni?: string) => void;
  onImportProfile: (profile: TunnelProfile) => void;
  onApplyProfilePatch: (patch: Partial<TunnelProfile>, toastText?: string) => void;
}

export function MoreToolsView({
  activeProfile,
  session,
  darkMode,
  onToggleDarkMode,
  onSendToInjector,
  onImportProfile,
  onApplyProfilePatch,
}: MoreToolsViewProps) {
  const [tool, setTool] = useState<
    'ai_assistant' | 'host_checker' | 'ssl_dns' | 'vault' | 'native_vps'
  >('ai_assistant');

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-[#121216]">
        <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-zinc-100 p-1 dark:bg-[#09090B]">
          {(
            [
              ['ai_assistant', 'AI Assistant'],
              ['host_checker', 'Host Checker'],
              ['ssl_dns', 'SSL & DNS'],
              ['vault', 'Export & Lock'],
              ['native_vps', 'Android & VPS'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTool(id)}
              className={`min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                tool === id
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-red-600/20 dark:text-red-300'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onToggleDarkMode}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-zinc-200 px-3.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          {darkMode ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5 text-red-600" />}
          <span>{darkMode ? 'Light Mode' : 'Dark Mode'}</span>
        </button>
      </div>

      {tool === 'ai_assistant' && (
        <AiAssistantView
          activeProfile={activeProfile}
          session={session}
          onApplyToActive={onApplyProfilePatch}
          onCreateFromAi={onImportProfile}
        />
      )}

      {tool === 'host_checker' && (
        <HostCheckerView onSendToInjector={onSendToInjector} />
      )}

      {tool === 'ssl_dns' && (
        <SslDnsView onSendToInjector={onSendToInjector} />
      )}

      {tool === 'vault' && (
        <ConfigVaultView
          activeProfile={activeProfile}
          onImportProfile={onImportProfile}
        />
      )}

      {tool === 'native_vps' && <NativeDeploymentView />}
    </div>
  );
}
