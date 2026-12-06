export type TunnelMode =
  | 'ssh_payload'
  | 'ssl_sni'
  | 'ws_ssl'
  | 'slowdns'
  | 'v2ray';

export type NavTab = 'home' | 'configs' | 'logs' | 'more';

export type TunnelStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface TunnelProfile {
  id: string;
  name: string;
  mode: TunnelMode;
  targetHost: string;
  targetPort: number;
  proxyHost: string;
  proxyPort: number;
  sniHost: string;
  usePayload: boolean;
  useTls: boolean;
  useProxy: boolean;
  keepAlive: boolean;
  splitDelayMs: number;
  timeoutMs: number;
  payload: string;
  notes: string;
  // SSH / Proxy credentials
  sshUsername?: string;
  sshPassword?: string;
  proxyUsername?: string;
  proxyPassword?: string;
  // V2Ray / Xray fields
  v2rayUuid?: string;
  v2rayNetwork?: 'ws' | 'tcp' | 'grpc' | 'h2';
  v2rayPath?: string;
  v2rayHostHeader?: string;
  v2raySecurity?: 'tls' | 'none' | 'reality';
  // SlowDNS (DNSTT) fields
  slowDnsNameserver?: string;
  slowDnsPubKey?: string;
  slowDnsResolver?: string;
  lockedFields?: {
    payload?: boolean;
    hostAndSni?: boolean;
    credentials?: boolean;
  };
  expiresAt?: string;
}

export interface ProbeLogEntry {
  ts: string;
  stage: 'DNS' | 'TCP' | 'TLS' | 'PAYLOAD' | 'HTTP' | 'INFO' | 'ERROR';
  message: string;
}

export interface TunnelSessionState {
  sessionId: string | null;
  status: TunnelStatus;
  errorMessage: string | null;
  target: string | null;
  endpoint: string | null;
  sniHost: string | null;
  connectedAt: number | null;
  pingMs: number | null;
  uplinkBytes: number;
  downlinkBytes: number;
  statusLine: string | null;
  headers: Record<string, string>;
  rawResponse: string;
  tlsInfo: {
    protocol: string | null;
    cipher: string;
    authorized: boolean;
    authorizationError: string | null;
    alpnProtocol: string | null;
    subjectCN: string | null;
    issuerCN: string | null;
    validTo: string | null;
  } | null;
  logs: ProbeLogEntry[];
}

export interface ProbeResult {
  ok: boolean;
  error?: string;
  target?: string;
  endpoint?: string;
  sniHost?: string | null;
  metrics?: {
    dnsMs: number;
    tcpMs: number;
    tlsMs: number;
    ttfbMs: number;
    totalMs: number;
    bytesSent: number;
    bytesReceived: number;
  };
  compiledPayload?: string;
  statusLine?: string;
  statusCode?: number | null;
  headers?: Record<string, string>;
  rawResponse?: string;
  tlsInfo?: TunnelSessionState['tlsInfo'];
  logs: ProbeLogEntry[];
}

export interface HostCheckRow {
  input: string;
  host: string;
  ip: string;
  port: number;
  ok: boolean;
  latencyMs: number;
  statusCode: number;
  statusMessage: string;
  server: string;
  location: string;
  cdnHint: string;
  tlsProtocol: string | null;
}

export interface SslInspection {
  ip: string;
  port: number;
  sniHost: string;
  dnsMs: number;
  handshakeMs: number;
  protocol: string | null;
  alpnProtocol: string;
  cipher: string;
  cipherVersion: string;
  authorized: boolean;
  authorizationError: string | null;
  certificate: {
    subjectCN: string | null;
    subjectOrg: string | null;
    issuerCN: string | null;
    issuerOrg: string | null;
    validFrom: string | null;
    validTo: string | null;
    fingerprint256: string | null;
    bits: number | null;
    subjectAltName: string | null;
  } | null;
}

export interface DnsLookupResult {
  ok: boolean;
  domain: string;
  resolver: string;
  latencyMs: number;
  records: {
    A: string[];
    AAAA: string[];
    CNAME: string[];
    NS: string[];
    TXT: string[];
    MX: string[];
  };
}

export interface DecodedProxyUri {
  scheme: 'vmess' | 'vless' | 'trojan' | 'ss' | 'ncfg';
  remarks: string;
  address: string;
  port: number;
  idOrPassword: string;
  network: string;
  tls: boolean;
  sni: string;
  hostHeader: string;
  path: string;
  rawJson: Record<string, unknown>;
}

export interface AiGeneratedConfig {
  name: string;
  mode: TunnelMode;
  targetHost: string;
  targetPort: number;
  sniHost: string;
  proxyHost: string;
  proxyPort: number;
  useTls: boolean;
  usePayload: boolean;
  useProxy: boolean;
  payload: string;
  sshUsername: string;
  sshPassword: string;
  v2rayUuid: string;
  v2rayNetwork: 'ws' | 'tcp' | 'grpc' | 'h2';
  v2rayPath: string;
  v2rayHostHeader: string;
  slowDnsNameserver: string;
  slowDnsPubKey: string;
  slowDnsResolver: string;
  notes: string;
}

export interface AiDiagnosisResult {
  headline: string;
  severity: 'healthy' | 'warning' | 'error' | string;
  rootCause: string;
  steps: string[];
  suggestedPatch: {
    applyAvailable: boolean;
    reason: string;
    mode?: string;
    targetPort?: number;
    sniHost?: string;
    useTls?: boolean;
    usePayload?: boolean;
    payload?: string;
  };
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}
