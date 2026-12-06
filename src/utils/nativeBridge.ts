import type { ProbeLogEntry, TunnelProfile, TunnelStatus } from '../types/network';

export interface NativeVpnEvent {
  status?: TunnelStatus;
  stage?: ProbeLogEntry['stage'];
  message?: string;
  uplinkBytes?: number;
  downlinkBytes?: number;
}

export interface CapacitorStartVpnOptions {
  sni: string;
  port: number;
  payload: string;
  sshHost: string;
  sshUser: string;
  sshPass: string;
}

export interface CapacitorNetCustomVpnPlugin {
  startVpn: (
    options: CapacitorStartVpnOptions
  ) => Promise<{ status?: string } | void> | void;
  stopVpn: () => Promise<{ status?: string } | void> | void;
}

interface NetCustomNativeInterface {
  isNativeAndroid: () => boolean;
  isVpnActive: () => boolean;
  startVpn: (configJson: string) => void;
  stopVpn: () => void;
}

declare global {
  interface Window {
    NetCustomNative?: NetCustomNativeInterface;
    __onNetCustomVpnEvent?: (event: NativeVpnEvent) => void;
    Capacitor?: {
      Plugins?: {
        NetCustomVpn?: CapacitorNetCustomVpnPlugin;
      };
    };
  }
}

export function isCapacitorVpnRuntime(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      window.Capacitor?.Plugins?.NetCustomVpn &&
      typeof window.Capacitor.Plugins.NetCustomVpn.startVpn === 'function'
  );
}

export function isNativeAndroidRuntime(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      window.NetCustomNative &&
      typeof window.NetCustomNative.isNativeAndroid === 'function' &&
      window.NetCustomNative.isNativeAndroid()
  );
}

export function startNativeVpnTunnel(profile: TunnelProfile): void {
  window.NetCustomNative?.startVpn(JSON.stringify(profile));
}

export function stopNativeVpnTunnel(): void {
  window.NetCustomNative?.stopVpn();
}

export function subscribeNativeVpnEvents(
  handler: (event: NativeVpnEvent) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  window.__onNetCustomVpnEvent = handler;
  return () => {
    if (window.__onNetCustomVpnEvent === handler) {
      delete window.__onNetCustomVpnEvent;
    }
  };
}
