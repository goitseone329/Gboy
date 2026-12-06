import type { DecodedProxyUri, TunnelProfile } from '../types/network';

export const PRESET_PROFILES: TunnelProfile[] = [
  {
    id: 'preset-ws-cf',
    name: 'Cloudflare WebSocket Upgrade',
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
      'GET / HTTP/1.1[crlf]Host: [host][crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf]User-Agent: [ua][crlf][crlf]',
    notes: 'Tests TLS 1.3 SNI handshake and HTTP/1.1 WebSocket upgrade header acceptance.',
  },
  {
    id: 'preset-http-keepalive',
    name: 'Direct HTTP Keep-Alive',
    mode: 'ssh_payload',
    targetHost: 'example.com',
    targetPort: 80,
    proxyHost: '',
    proxyPort: 8080,
    sniHost: '',
    usePayload: true,
    useTls: false,
    useProxy: false,
    keepAlive: true,
    splitDelayMs: 120,
    timeoutMs: 6000,
    payload:
      'HEAD / HTTP/1.1[crlf]Host: [host][crlf]X-Online-Host: [host][crlf]Connection: Keep-Alive[crlf]User-Agent: [ua][crlf][crlf]',
    notes: 'Tests plain TCP port 80 payload injection with Keep-Alive and Online-Host headers.',
  },
  {
    id: 'preset-tls-sni',
    name: 'TLS / SNI Handshake Check',
    mode: 'ssl_sni',
    targetHost: 'httpbin.org',
    targetPort: 443,
    proxyHost: '',
    proxyPort: 8080,
    sniHost: 'httpbin.org',
    usePayload: true,
    useTls: true,
    useProxy: false,
    keepAlive: false,
    splitDelayMs: 120,
    timeoutMs: 6000,
    payload:
      'GET /get HTTP/1.1[crlf]Host: [host][crlf]User-Agent: [ua][crlf]Connection: close[crlf][crlf]',
    notes: 'Inspects certificate chain, ALPN negotiation, and HTTP response over TLS.',
  },
];

export const PAYLOAD_MACROS: { token: string; label: string }[] = [
  { token: '[crlf]', label: 'CRLF (\\r\\n)' },
  { token: '[lf]', label: 'LF (\\n)' },
  { token: '[protocol]', label: 'HTTP/1.1' },
  { token: '[host_port]', label: 'Host:Port' },
  { token: '[host]', label: 'Host' },
  { token: '[port]', label: 'Port' },
  { token: '[ua]', label: 'User-Agent' },
  { token: '[raw]', label: 'Raw CONNECT' },
  { token: '[split]', label: 'Split Packet' },
  { token: '[delay_split]', label: 'Delay Split' },
];

export function previewCompiledPayload(
  template: string,
  targetHost: string,
  targetPort: number
): string {
  const host = targetHost.trim() || 'example.com';
  const port = targetPort || 80;
  const hostPort = `${host}:${port}`;
  const rawFallback = `CONNECT ${hostPort} HTTP/1.1\r\nHost: ${hostPort}\r\n\r\n`;

  return template
    .replace(/\[raw\]/gi, rawFallback)
    .replace(/\[real_raw\]/gi, rawFallback)
    .replace(/\[host_port\]/gi, hostPort)
    .replace(/\[host\]/gi, host)
    .replace(/\[port\]/gi, String(port))
    .replace(/\[protocol\]/gi, 'HTTP/1.1')
    .replace(/\[ua\]/gi, 'NetCustom/1.0 (Linux; Web Probe)')
    .replace(/\[crlf\]/gi, '\r\n')
    .replace(/\[lfcr\]/gi, '\n\r')
    .replace(/\[cr\]/gi, '\r')
    .replace(/\[lf\]/gi, '\n')
    .replace(/\[tab\]/gi, '\t');
}

export interface GeneratorOptions {
  injectHost: string;
  method: 'CONNECT' | 'GET' | 'POST' | 'HEAD' | 'PUT' | 'OPTIONS';
  injectionType: 'normal' | 'front_inject' | 'back_inject';
  onlineHost: boolean;
  forwardHost: boolean;
  keepAlive: boolean;
  userAgent: boolean;
  websocketUpgrade: boolean;
  dualConnect: boolean;
  splitMode: 'none' | 'split' | 'delay_split';
}

export function buildGeneratedPayload(opts: GeneratorOptions): string {
  const host = opts.injectHost.trim() || 'bug.example.com';
  const extraHeaders: string[] = [];

  if (opts.onlineHost) extraHeaders.push(`X-Online-Host: ${host}[crlf]`);
  if (opts.forwardHost) extraHeaders.push(`X-Forward-Host: ${host}[crlf]`);
  if (opts.websocketUpgrade) {
    extraHeaders.push('Upgrade: websocket[crlf]');
    extraHeaders.push('Connection: Upgrade[crlf]');
  } else if (opts.keepAlive) {
    extraHeaders.push('Connection: Keep-Alive[crlf]');
  }
  if (opts.userAgent) extraHeaders.push('User-Agent: [ua][crlf]');

  const splitToken =
    opts.splitMode === 'split'
      ? '[split]'
      : opts.splitMode === 'delay_split'
        ? '[delay_split]'
        : '';

  const frontReq = `${opts.method} http://${host}/ [protocol][crlf]Host: ${host}[crlf]${extraHeaders.join('')}[crlf]`;
  const connectReq = `CONNECT [host_port] [protocol][crlf]Host: ${host}[crlf]${extraHeaders.join('')}[crlf]`;

  if (opts.injectionType === 'front_inject') {
    const second = opts.dualConnect ? `[raw]${splitToken}[raw]` : '[raw]';
    return `${frontReq}${splitToken || '[split]'}${second}`;
  }

  if (opts.injectionType === 'back_inject') {
    const first = opts.dualConnect ? `[raw]${splitToken}[raw]` : '[raw]';
    return `${first}${splitToken || '[split]'}${frontReq}`;
  }

  // Normal injection
  if (opts.method === 'CONNECT') {
    return opts.dualConnect ? `${connectReq}${splitToken}${connectReq}` : connectReq;
  }

  const normalReq = `${opts.method} / [protocol][crlf]Host: ${host}[crlf]${extraHeaders.join('')}[crlf]`;
  return opts.dualConnect ? `${normalReq}${splitToken}${connectReq}` : normalReq;
}

// ---------------------------------------------------------------------------
// .ncfg Config Export / Import + Optional AES-GCM Passphrase Protection
// ---------------------------------------------------------------------------

interface NcfgEnvelope {
  format: 'netcustom-v1';
  encrypted: boolean;
  iv?: string;
  salt?: string;
  data: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function exportProfileBundle(
  profile: TunnelProfile,
  passphrase?: string
): Promise<string> {
  const payloadJson = JSON.stringify(profile);
  const enc = new TextEncoder();

  if (passphrase && passphrase.trim().length > 0) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(passphrase.trim(), salt);
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      enc.encode(payloadJson)
    );
    const envelope: NcfgEnvelope = {
      format: 'netcustom-v1',
      encrypted: true,
      iv: bytesToBase64(iv),
      salt: bytesToBase64(salt),
      data: bytesToBase64(new Uint8Array(cipherBuf)),
    };
    return `ncfg://${bytesToBase64(enc.encode(JSON.stringify(envelope)))}`;
  }

  const envelope: NcfgEnvelope = {
    format: 'netcustom-v1',
    encrypted: false,
    data: bytesToBase64(enc.encode(payloadJson)),
  };
  return `ncfg://${bytesToBase64(enc.encode(JSON.stringify(envelope)))}`;
}

export async function importProfileBundle(
  rawText: string,
  passphrase?: string
): Promise<TunnelProfile> {
  const cleaned = rawText.trim();
  const b64Part = cleaned.startsWith('ncfg://') ? cleaned.slice(7) : cleaned;
  const dec = new TextDecoder();

  let envelope: NcfgEnvelope;
  try {
    const jsonStr = dec.decode(base64ToBytes(b64Part));
    envelope = JSON.parse(jsonStr) as NcfgEnvelope;
  } catch {
    throw new Error('Invalid config bundle format. Expected ncfg:// or Base64 JSON.');
  }

  if (envelope.format !== 'netcustom-v1' || typeof envelope.data !== 'string') {
    throw new Error('Unsupported config bundle version.');
  }

  let profileJson = '';
  if (envelope.encrypted) {
    if (!passphrase || !passphrase.trim()) {
      throw new Error('This config is passphrase-locked. Enter the passphrase to unlock.');
    }
    if (!envelope.iv || !envelope.salt) {
      throw new Error('Corrupted encrypted config metadata.');
    }
    const iv = base64ToBytes(envelope.iv);
    const salt = base64ToBytes(envelope.salt);
    const cipherBytes = base64ToBytes(envelope.data);
    const key = await deriveAesKey(passphrase.trim(), salt);
    try {
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv as BufferSource },
        key,
        cipherBytes as BufferSource
      );
      profileJson = dec.decode(plainBuf);
    } catch {
      throw new Error('Incorrect passphrase or corrupted config data.');
    }
  } else {
    profileJson = dec.decode(base64ToBytes(envelope.data));
  }

  const parsed = JSON.parse(profileJson) as TunnelProfile;
  if (parsed.expiresAt) {
    const exp = Date.parse(parsed.expiresAt);
    if (!Number.isNaN(exp) && exp < Date.now()) {
      throw new Error(`Config expired on ${parsed.expiresAt}.`);
    }
  }

  return {
    ...parsed,
    id: `imported-${Date.now()}`,
  };
}

// ---------------------------------------------------------------------------
// .netcustom (JSON) Export / Import
// ---------------------------------------------------------------------------

const VALID_MODES = new Set([
  'ssh_payload',
  'ssl_sni',
  'ws_ssl',
  'slowdns',
  'v2ray',
]);

export function exportNetCustomJson(profile: TunnelProfile): string {
  const doc: Record<string, unknown> = {
    format: 'netcustom-json-v1',
    name: profile.name,
    mode: profile.mode,
    targetHost: profile.targetHost,
    targetPort: profile.targetPort,
    sniHost: profile.sniHost,
    proxyHost: profile.proxyHost,
    proxyPort: profile.proxyPort,
    useTls: profile.useTls,
    usePayload: profile.usePayload,
    useProxy: profile.useProxy,
    keepAlive: profile.keepAlive,
    splitDelayMs: profile.splitDelayMs,
    timeoutMs: profile.timeoutMs,
    payload: profile.payload,
    notes: profile.notes,
    exportedAt: new Date().toISOString(),
  };

  if (profile.sshUsername) doc.sshUsername = profile.sshUsername;
  if (profile.sshPassword) doc.sshPassword = profile.sshPassword;
  if (profile.v2rayUuid) doc.v2rayUuid = profile.v2rayUuid;
  if (profile.v2rayNetwork) doc.v2rayNetwork = profile.v2rayNetwork;
  if (profile.v2rayPath) doc.v2rayPath = profile.v2rayPath;
  if (profile.v2rayHostHeader) doc.v2rayHostHeader = profile.v2rayHostHeader;
  if (profile.slowDnsNameserver) doc.slowDnsNameserver = profile.slowDnsNameserver;
  if (profile.slowDnsPubKey) doc.slowDnsPubKey = profile.slowDnsPubKey;
  if (profile.slowDnsResolver) doc.slowDnsResolver = profile.slowDnsResolver;
  if (profile.expiresAt) doc.expiresAt = profile.expiresAt;

  return JSON.stringify(doc, null, 2);
}

export function downloadNetCustomFile(profile: TunnelProfile): void {
  const json = exportNetCustomJson(profile);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeName = profile.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  a.download = `${safeName || 'config'}.netcustom`;
  a.click();
  URL.revokeObjectURL(url);
}

export function parseNetCustomJson(rawText: string): TunnelProfile {
  let parsed: Record<string, unknown>;
  try {
    const obj = JSON.parse(rawText.trim());
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('Expected a JSON object.');
    }
    parsed = obj as Record<string, unknown>;
  } catch {
    throw new Error('Invalid .netcustom JSON file.');
  }

  const rawSni =
    typeof parsed.sniHost === 'string'
      ? parsed.sniHost.trim()
      : typeof parsed.sni === 'string'
        ? parsed.sni.trim()
        : '';
  const rawTarget =
    typeof parsed.targetHost === 'string'
      ? parsed.targetHost.trim()
      : typeof parsed.sshHost === 'string'
        ? parsed.sshHost.trim()
        : typeof parsed.host === 'string'
          ? parsed.host.trim()
          : rawSni;

  if (!rawTarget && !rawSni) {
    throw new Error('Invalid .netcustom config: missing SSH host or SNI host.');
  }

  const targetHost = rawTarget || rawSni;
  const sniHost = rawSni || targetHost;
  const portCandidate = Number(parsed.targetPort ?? parsed.port);
  const targetPort =
    Number.isInteger(portCandidate) && portCandidate >= 1 && portCandidate <= 65535
      ? portCandidate
      : 443;
  const payload = typeof parsed.payload === 'string' ? parsed.payload : '';
  const useTls =
    typeof parsed.useTls === 'boolean' ? parsed.useTls : targetPort === 443 || Boolean(sniHost);
  const usePayload =
    typeof parsed.usePayload === 'boolean' ? parsed.usePayload : payload.trim().length > 0;
  const rawMode = typeof parsed.mode === 'string' ? parsed.mode.trim() : '';
  const mode = VALID_MODES.has(rawMode)
    ? (rawMode as TunnelProfile['mode'])
    : useTls && usePayload
      ? 'ws_ssl'
      : useTls
        ? 'ssl_sni'
        : 'ssh_payload';

  const name =
    typeof parsed.name === 'string' && parsed.name.trim()
      ? parsed.name.trim()
      : `${targetHost} (${targetPort})`;

  const sshUsername =
    typeof parsed.sshUsername === 'string'
      ? parsed.sshUsername
      : typeof parsed.sshUser === 'string'
        ? parsed.sshUser
        : undefined;
  const sshPassword =
    typeof parsed.sshPassword === 'string'
      ? parsed.sshPassword
      : typeof parsed.sshPass === 'string'
        ? parsed.sshPass
        : undefined;

  return {
    id: `netcustom-${Date.now()}`,
    name,
    mode,
    targetHost,
    targetPort,
    proxyHost: typeof parsed.proxyHost === 'string' ? parsed.proxyHost.trim() : '',
    proxyPort: Number(parsed.proxyPort) || 8080,
    sniHost,
    usePayload,
    useTls,
    useProxy: Boolean(parsed.useProxy),
    keepAlive: typeof parsed.keepAlive === 'boolean' ? parsed.keepAlive : true,
    splitDelayMs: Number(parsed.splitDelayMs) || 120,
    timeoutMs: Number(parsed.timeoutMs) || 6000,
    payload:
      payload ||
      'GET / HTTP/1.1[crlf]Host: [host][crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]',
    notes:
      typeof parsed.notes === 'string' && parsed.notes.trim()
        ? parsed.notes
        : 'Imported from .netcustom JSON config',
    sshUsername,
    sshPassword,
    v2rayUuid: typeof parsed.v2rayUuid === 'string' ? parsed.v2rayUuid : undefined,
    v2rayNetwork:
      parsed.v2rayNetwork === 'ws' ||
      parsed.v2rayNetwork === 'tcp' ||
      parsed.v2rayNetwork === 'grpc' ||
      parsed.v2rayNetwork === 'h2'
        ? parsed.v2rayNetwork
        : undefined,
    v2rayPath: typeof parsed.v2rayPath === 'string' ? parsed.v2rayPath : undefined,
    v2rayHostHeader:
      typeof parsed.v2rayHostHeader === 'string' ? parsed.v2rayHostHeader : undefined,
    slowDnsNameserver:
      typeof parsed.slowDnsNameserver === 'string' ? parsed.slowDnsNameserver : undefined,
    slowDnsPubKey:
      typeof parsed.slowDnsPubKey === 'string' ? parsed.slowDnsPubKey : undefined,
    slowDnsResolver:
      typeof parsed.slowDnsResolver === 'string' ? parsed.slowDnsResolver : undefined,
    expiresAt: typeof parsed.expiresAt === 'string' ? parsed.expiresAt : undefined,
  };
}

// ---------------------------------------------------------------------------
// V2Ray / Trojan / Shadowsocks URI Decoder
// ---------------------------------------------------------------------------

export function decodeProxyShareUri(rawUri: string): DecodedProxyUri {
  const trimmed = rawUri.trim();

  if (trimmed.startsWith('vmess://')) {
    const encoded = trimmed.slice(8).trim();
    const decodedStr = new TextDecoder().decode(base64ToBytes(encoded));
    const json = JSON.parse(decodedStr) as Record<string, unknown>;
    return {
      scheme: 'vmess',
      remarks: String(json.ps || 'VMess Node'),
      address: String(json.add || ''),
      port: Number(json.port) || 443,
      idOrPassword: String(json.id || ''),
      network: String(json.net || 'tcp'),
      tls: String(json.tls || '').toLowerCase() === 'tls',
      sni: String(json.sni || json.host || ''),
      hostHeader: String(json.host || ''),
      path: String(json.path || '/'),
      rawJson: json,
    };
  }

  if (trimmed.startsWith('vless://') || trimmed.startsWith('trojan://')) {
    const scheme = trimmed.startsWith('vless://') ? 'vless' : 'trojan';
    const url = new URL(trimmed);
    const params = url.searchParams;
    const security = params.get('security') || '';
    return {
      scheme,
      remarks: decodeURIComponent(url.hash.replace(/^#/, '') || `${scheme.toUpperCase()} Node`),
      address: url.hostname,
      port: Number(url.port) || 443,
      idOrPassword: decodeURIComponent(url.username || ''),
      network: params.get('type') || 'tcp',
      tls: security === 'tls' || security === 'xtls' || security === 'reality',
      sni: params.get('sni') || params.get('peer') || '',
      hostHeader: params.get('host') || '',
      path: params.get('path') || '/',
      rawJson: Object.fromEntries(params.entries()),
    };
  }

  if (trimmed.startsWith('ss://')) {
    const withoutPrefix = trimmed.slice(5);
    const [mainPart, hashPart] = withoutPrefix.split('#');
    const remarks = hashPart ? decodeURIComponent(hashPart) : 'Shadowsocks Node';
    let methodAndPass = '';
    let hostPort = '';

    if (mainPart.includes('@')) {
      const [userInfo, serverPart] = mainPart.split('@');
      hostPort = serverPart;
      try {
        methodAndPass = new TextDecoder().decode(base64ToBytes(userInfo));
      } catch {
        methodAndPass = userInfo;
      }
    } else {
      const decoded = new TextDecoder().decode(base64ToBytes(mainPart));
      const [userInfo, serverPart] = decoded.split('@');
      methodAndPass = userInfo || '';
      hostPort = serverPart || '';
    }

    const [addr, portStr] = hostPort.split(':');
    return {
      scheme: 'ss',
      remarks,
      address: addr || '',
      port: Number(portStr) || 8388,
      idOrPassword: methodAndPass,
      network: 'tcp',
      tls: false,
      sni: '',
      hostHeader: '',
      path: '/',
      rawJson: { credentials: methodAndPass, server: hostPort },
    };
  }

  throw new Error('Supported URI formats: vmess://, vless://, trojan://, ss://');
}
