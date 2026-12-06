import express from 'express';
import type { Request, Response } from 'express';
import dns from 'node:dns';
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';
import type { GenerateContentResponse } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// ---------------------------------------------------------------------------
// SSRF & Host Validation Helpers
// ---------------------------------------------------------------------------

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    num = (num << 8) | n;
  }
  return num >>> 0;
}

function isPrivateIpv4(ip: string): boolean {
  const num = ipv4ToInt(ip);
  if (num === null) return true;
  const first = (num >>> 24) & 0xff;
  const second = (num >>> 16) & 0xff;

  if (first === 0) return true; // 0.0.0.0/8
  if (first === 10) return true; // 10.0.0.0/8
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64.0.0/10 CGNAT
  if (first === 127) return true; // 127.0.0.0/8 loopback
  if (first === 169 && second === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12
  if (first === 192 && second === 0 && ((num >>> 8) & 0xff) === 0) return true; // 192.0.0.0/24
  if (first === 192 && second === 168) return true; // 192.168.0.0/16
  if (first === 198 && (second === 18 || second === 19)) return true; // 198.18.0.0/15
  if (first >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const v4 = net.isIPv4(ip);
  if (v4) return isPrivateIpv4(ip);

  if (!net.isIPv6(ip)) return true;

  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (net.isIPv4(mapped)) return isPrivateIpv4(mapped);
  }
  // fc00::/7 (Unique Local)
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
  // fe80::/10 (Link-local)
  if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
    return true;
  }
  // ff00::/8 (Multicast)
  if (ip.startsWith('ff')) return true;

  return false;
}

function sanitizeHostInput(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let host = raw.trim();
  host = host.replace(/^https?:\/\//i, '');
  host = host.split('/')[0] ?? '';
  // Handle [ipv6]:port or host:port
  if (host.startsWith('[')) {
    const endIdx = host.indexOf(']');
    if (endIdx !== -1) host = host.slice(1, endIdx);
  } else if (host.includes(':') && net.isIPv6(host) === false) {
    host = host.split(':')[0] ?? '';
  }
  return host.trim().toLowerCase();
}

function validateDomainSyntax(host: string): boolean {
  if (!host || host.length > 253) return false;
  if (/\s|[\x00-\x1f\x7f]/.test(host)) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return false;
  }
  if (net.isIP(host) !== 0) return true;
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host);
}

function clampPort(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return fallback;
  return n;
}

function clampTimeout(raw: unknown, fallback = 6000): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.round(n), 1000), 12000);
}

interface ResolvedEndpoint {
  host: string;
  ip: string;
  family: 4 | 6;
  dnsMs: number;
}

async function resolvePublicHost(rawHost: unknown): Promise<ResolvedEndpoint> {
  const host = sanitizeHostInput(rawHost);
  if (!validateDomainSyntax(host)) {
    throw new Error('Invalid or restricted hostname. Localhost and internal domains are blocked.');
  }

  const start = performance.now();
  const ipType = net.isIP(host);
  if (ipType !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error(`Target IP (${host}) is in a private or reserved range.`);
    }
    return {
      host,
      ip: host,
      family: ipType === 6 ? 6 : 4,
      dnsMs: 0,
    };
  }

  const records = await dns.promises.lookup(host, { all: true });
  const dnsMs = Math.round(performance.now() - start);
  if (!records.length) {
    throw new Error(`DNS lookup returned no addresses for ${host}.`);
  }

  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(`Resolved address for ${host} is in a private or restricted network range.`);
    }
  }

  const ipv4 = records.find((r) => r.family === 4);
  const chosen = ipv4 ?? records[0];
  return {
    host,
    ip: chosen.address,
    family: chosen.family === 6 ? 6 : 4,
    dnsMs,
  };
}

// ---------------------------------------------------------------------------
// HTTP Custom Payload Compiler
// ---------------------------------------------------------------------------

function compilePayloadTemplate(
  template: string,
  targetHost: string,
  targetPort: number,
  userAgent = 'NetCustom/1.0 (Linux; Web Probe)'
): string {
  const hostPort = `${targetHost}:${targetPort}`;
  const rawFallback = `CONNECT ${hostPort} HTTP/1.1\r\nHost: ${hostPort}\r\n\r\n`;

  return template
    .replace(/\[raw\]/gi, rawFallback)
    .replace(/\[real_raw\]/gi, rawFallback)
    .replace(/\[host_port\]/gi, hostPort)
    .replace(/\[host\]/gi, targetHost)
    .replace(/\[port\]/gi, String(targetPort))
    .replace(/\[protocol\]/gi, 'HTTP/1.1')
    .replace(/\[ua\]/gi, userAgent)
    .replace(/\[crlf\]/gi, '\r\n')
    .replace(/\[lfcr\]/gi, '\n\r')
    .replace(/\[cr\]/gi, '\r')
    .replace(/\[lf\]/gi, '\n')
    .replace(/\[tab\]/gi, '\t');
}

function splitPayloadChunks(compiled: string): { chunks: string[]; hasDelaySplit: boolean } {
  const hasDelaySplit = /\[delay_split\]/i.test(compiled);
  const parts = compiled.split(/\[(?:delay_)?split\]/gi);
  return { chunks: parts.filter((p) => p.length > 0), hasDelaySplit };
}

interface ProbeLogEntry {
  ts: string;
  stage: 'DNS' | 'TCP' | 'TLS' | 'PAYLOAD' | 'HTTP' | 'INFO' | 'ERROR';
  message: string;
}

function nowTime(): string {
  return new Date().toISOString().slice(11, 23);
}

interface TunnelSession {
  id: string;
  targetHost: string;
  targetPort: number;
  connectHost: string;
  connectPort: number;
  resolvedIp: string;
  family: 4 | 6;
  useTls: boolean;
  sniHost: string;
  useProxy: boolean;
  proxyHost: string;
  proxyPort: number;
  connectedAt: number;
  lastActiveAt: number;
  uplinkBytes: number;
  downlinkBytes: number;
  lastPingMs: number;
}

const activeSessions = new Map<string, TunnelSession>();

function pruneStaleSessions() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, sess] of activeSessions.entries()) {
    if (sess.lastActiveAt < cutoff) {
      activeSessions.delete(id);
    }
  }
}

interface SocketProbeInput {
  targetHost: string;
  targetPort: number;
  useProxy: boolean;
  proxyHost: string;
  proxyPort: number;
  useTls: boolean;
  usePayload: boolean;
  sniHost: string;
  payload: string;
  splitDelayMs: number;
  timeoutMs: number;
}

async function executeSocketProbe(input: SocketProbeInput) {
  const logs: ProbeLogEntry[] = [];
  const log = (stage: ProbeLogEntry['stage'], message: string) => {
    logs.push({ ts: nowTime(), stage, message });
  };

  const connectHost = input.useProxy ? input.proxyHost : input.targetHost;
  const connectPort = input.useProxy ? input.proxyPort : input.targetPort;

  log(
    'INFO',
    `Connecting to ${input.targetHost}:${input.targetPort}${input.useProxy ? ` via proxy ${input.proxyHost}:${input.proxyPort}` : ''}`
  );
  const resolved = await resolvePublicHost(connectHost);
  log('DNS', `Resolved ${resolved.host} -> ${resolved.ip} (IPv${resolved.family}) in ${resolved.dnsMs}ms`);

  const rawTemplate =
    input.usePayload && input.payload.trim()
      ? input.payload
      : `HEAD / HTTP/1.1[crlf]Host: ${input.targetHost}[crlf]Connection: close[crlf][crlf]`;

  const compiled = compilePayloadTemplate(rawTemplate, input.targetHost, input.targetPort);
  const { chunks, hasDelaySplit } = splitPayloadChunks(compiled);
  const previewSent = chunks.join('');

  const totalStart = performance.now();
  let tcpMs = 0;
  let tlsMs = 0;
  let ttfbMs = 0;

  const result = await new Promise<{
    statusLine: string;
    statusCode: number | null;
    headers: Record<string, string>;
    rawResponse: string;
    bytesSent: number;
    bytesReceived: number;
    tlsInfo: Record<string, unknown> | null;
  }>((resolve, reject) => {
    let settled = false;
    let socket: net.Socket | tls.TLSSocket | null = null;
    let responseBuffer = '';
    let firstByteAt = 0;
    let bytesSent = 0;
    let tlsInfo: Record<string, unknown> | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (socket && !socket.destroyed) socket.destroy();

      const headerEndIdx = responseBuffer.indexOf('\r\n\r\n');
      const headSection = headerEndIdx !== -1 ? responseBuffer.slice(0, headerEndIdx) : responseBuffer;
      const lines = headSection.split(/\r?\n/);
      const statusLine = lines[0]?.trim() || '';
      const statusMatch = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/i.exec(statusLine);
      const statusCode = statusMatch ? Number(statusMatch[1]) : null;
      const headers: Record<string, string> = {};
      for (let i = 1; i < lines.length; i++) {
        const colon = lines[i].indexOf(':');
        if (colon > 0) {
          const key = lines[i].slice(0, colon).trim().toLowerCase();
          const val = lines[i].slice(colon + 1).trim();
          headers[key] = headers[key] ? `${headers[key]}, ${val}` : val;
        }
      }

      resolve({
        statusLine,
        statusCode,
        headers,
        rawResponse: responseBuffer.slice(0, 8192),
        bytesSent,
        bytesReceived: Buffer.byteLength(responseBuffer, 'utf8'),
        tlsInfo,
      });
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      if (socket && !socket.destroyed) socket.destroy();
      reject(err);
    };

    const timer = setTimeout(() => {
      if (responseBuffer.length > 0) {
        log('INFO', `Read timeout reached after ${input.timeoutMs}ms; returning captured response.`);
        finish();
      } else {
        fail(new Error(`Connection timed out after ${input.timeoutMs}ms.`));
      }
    }, input.timeoutMs);

    const sendChunks = async (activeSocket: net.Socket) => {
      try {
        for (let i = 0; i < chunks.length; i++) {
          const chunk = chunks[i];
          if (i > 0) {
            const wait = hasDelaySplit ? input.splitDelayMs : 40;
            log('PAYLOAD', `Executing split pause (${wait}ms) before chunk #${i + 1}`);
            await new Promise((r) => setTimeout(r, wait));
          }
          if (activeSocket.destroyed) break;
          const buf = Buffer.from(chunk, 'utf8');
          bytesSent += buf.length;
          activeSocket.write(buf);
          log('PAYLOAD', `Sent chunk #${i + 1} (${buf.length} bytes)`);
        }
      } catch (err) {
        log('ERROR', err instanceof Error ? err.message : 'Failed writing payload');
      }
    };

    const tcpStart = performance.now();
    const rawTcp = net.connect({
      host: resolved.ip,
      port: connectPort,
      family: resolved.family,
    });
    socket = rawTcp;

    rawTcp.on('error', (err) => {
      clearTimeout(timer);
      fail(err);
    });

    rawTcp.on('connect', () => {
      tcpMs = Math.round(performance.now() - tcpStart);
      log('TCP', `TCP socket connected to ${resolved.ip}:${connectPort} in ${tcpMs}ms`);

      if (input.useTls) {
        const tlsStart = performance.now();
        log('TLS', `Initiating TLS handshake (SNI: ${input.sniHost || input.targetHost})`);
        const tlsSocket = tls.connect({
          socket: rawTcp,
          servername: input.sniHost || input.targetHost,
          rejectUnauthorized: false,
          ALPNProtocols: ['http/1.1'],
        });
        socket = tlsSocket;

        tlsSocket.on('error', (err) => {
          clearTimeout(timer);
          fail(err);
        });

        tlsSocket.on('secureConnect', () => {
          tlsMs = Math.round(performance.now() - tlsStart);
          const cipher = tlsSocket.getCipher();
          const proto = tlsSocket.getProtocol();
          const cert = tlsSocket.getPeerCertificate(false);
          tlsInfo = {
            protocol: proto,
            cipher: cipher?.name ?? 'unknown',
            authorized: tlsSocket.authorized,
            authorizationError: tlsSocket.authorizationError ?? null,
            alpnProtocol: tlsSocket.alpnProtocol || null,
            subjectCN: cert?.subject?.CN ?? null,
            issuerCN: cert?.issuer?.CN ?? cert?.issuer?.O ?? null,
            validTo: cert?.valid_to ?? null,
          };
          log(
            'TLS',
            `TLS established (${proto ?? 'TLS'}, ${cipher?.name ?? 'cipher'}) in ${tlsMs}ms · Cert CN: ${cert?.subject?.CN ?? 'N/A'}`
          );
          void sendChunks(tlsSocket);
        });

        tlsSocket.on('data', (chunk: Buffer) => {
          if (!firstByteAt) {
            firstByteAt = performance.now();
            ttfbMs = Math.round(firstByteAt - totalStart);
            log('HTTP', `First response byte received at ${ttfbMs}ms`);
          }
          responseBuffer += chunk.toString('utf8');
          if (responseBuffer.length >= 16384 || responseBuffer.includes('\r\n\r\n')) {
            setTimeout(() => {
              clearTimeout(timer);
              finish();
            }, 120);
          }
        });

        tlsSocket.on('end', () => {
          clearTimeout(timer);
          finish();
        });
      } else {
        void sendChunks(rawTcp);
        rawTcp.on('data', (chunk: Buffer) => {
          if (!firstByteAt) {
            firstByteAt = performance.now();
            ttfbMs = Math.round(firstByteAt - totalStart);
            log('HTTP', `First response byte received at ${ttfbMs}ms`);
          }
          responseBuffer += chunk.toString('utf8');
          if (responseBuffer.length >= 16384 || responseBuffer.includes('\r\n\r\n')) {
            setTimeout(() => {
              clearTimeout(timer);
              finish();
            }, 120);
          }
        });

        rawTcp.on('end', () => {
          clearTimeout(timer);
          finish();
        });
      }
    });
  });

  const totalMs = Math.round(performance.now() - totalStart);
  if (result.statusLine) {
    log('HTTP', `Server responded: ${result.statusLine}`);
  } else {
    log('INFO', `Connection verified (${result.bytesReceived} bytes received).`);
  }

  return {
    resolved,
    connectHost,
    connectPort,
    previewSent,
    metrics: {
      dnsMs: resolved.dnsMs,
      tcpMs,
      tlsMs,
      ttfbMs,
      totalMs,
      bytesSent: result.bytesSent,
      bytesReceived: result.bytesReceived,
    },
    result,
    logs,
  };
}

// ---------------------------------------------------------------------------
// Express App & API Routes
// ---------------------------------------------------------------------------

const app = express();
app.use(express.json({ limit: '256kb' }));

app.post('/api/ping', async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const useProxy = Boolean(body.useProxy && typeof body.proxyHost === 'string' && body.proxyHost.trim());
    const targetHost = sanitizeHostInput(useProxy ? body.proxyHost : body.targetHost);
    const targetPort = clampPort(
      useProxy ? body.proxyPort : body.targetPort,
      body.useTls ? 443 : 80
    );
    const useTls = Boolean(body.useTls);
    const sniHost =
      typeof body.sniHost === 'string' && body.sniHost.trim()
        ? sanitizeHostInput(body.sniHost)
        : sanitizeHostInput(body.targetHost);
    const timeoutMs = clampTimeout(body.timeoutMs, 5000);

    if (!validateDomainSyntax(targetHost)) {
      res.status(400).json({ ok: false, error: 'Invalid or restricted hostname.' });
      return;
    }

    const resolved = await resolvePublicHost(targetHost);
    const start = performance.now();

    const rttInfo = await new Promise<{ latencyMs: number; tlsProtocol: string | null }>((resolve, reject) => {
      const tcpSock = net.connect({
        host: resolved.ip,
        port: targetPort,
        family: resolved.family,
      });
      let activeSock: net.Socket | tls.TLSSocket = tcpSock;

      const timer = setTimeout(() => {
        if (!activeSock.destroyed) activeSock.destroy();
        reject(new Error(`Ping timeout (${timeoutMs}ms)`));
      }, timeoutMs);

      tcpSock.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      tcpSock.on('connect', () => {
        if (useTls) {
          const tlsSock = tls.connect({
            socket: tcpSock,
            servername: sniHost || targetHost,
            rejectUnauthorized: false,
          });
          activeSock = tlsSock;
          tlsSock.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
          tlsSock.on('secureConnect', () => {
            clearTimeout(timer);
            const latencyMs = Math.max(1, Math.round(performance.now() - start));
            const proto = tlsSock.getProtocol();
            tlsSock.end();
            resolve({ latencyMs, tlsProtocol: proto });
          });
        } else {
          clearTimeout(timer);
          const latencyMs = Math.max(1, Math.round(performance.now() - start));
          tcpSock.end();
          resolve({ latencyMs, tlsProtocol: null });
        }
      });
    });

    res.json({
      ok: true,
      ip: resolved.ip,
      port: targetPort,
      dnsMs: resolved.dnsMs,
      latencyMs: rttInfo.latencyMs,
      tlsProtocol: rttInfo.tlsProtocol,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Ping failed.',
    });
  }
});

app.post('/api/tunnel/connect', async (req: Request, res: Response) => {
  pruneStaleSessions();
  const body = req.body ?? {};
  const targetHost = sanitizeHostInput(body.targetHost);
  const targetPort = clampPort(body.targetPort, body.useTls ? 443 : 80);
  const useProxy = Boolean(body.useProxy && typeof body.proxyHost === 'string' && body.proxyHost.trim());
  const proxyHost = useProxy ? sanitizeHostInput(body.proxyHost) : '';
  const proxyPort = useProxy ? clampPort(body.proxyPort, 8080) : targetPort;
  const useTls = Boolean(body.useTls);
  const usePayload = Boolean(body.usePayload);
  const sniHost =
    typeof body.sniHost === 'string' && body.sniHost.trim()
      ? sanitizeHostInput(body.sniHost)
      : targetHost;
  const timeoutMs = clampTimeout(body.timeoutMs, 6000);
  const splitDelayMs = Math.min(Math.max(Number(body.splitDelayMs) || 120, 20), 600);
  const payload = typeof body.payload === 'string' ? body.payload : '';

  if (!validateDomainSyntax(targetHost)) {
    res.status(400).json({ ok: false, error: 'Please provide a valid public target hostname or IP.' });
    return;
  }
  if (useProxy && !validateDomainSyntax(proxyHost)) {
    res.status(400).json({ ok: false, error: 'Invalid or restricted proxy hostname.' });
    return;
  }

  try {
    const out = await executeSocketProbe({
      targetHost,
      targetPort,
      useProxy,
      proxyHost,
      proxyPort,
      useTls,
      usePayload,
      sniHost,
      payload,
      splitDelayMs,
      timeoutMs,
    });

    const sessionId = crypto.randomUUID();
    const now = Date.now();
    const session: TunnelSession = {
      id: sessionId,
      targetHost,
      targetPort,
      connectHost: out.connectHost,
      connectPort: out.connectPort,
      resolvedIp: out.resolved.ip,
      family: out.resolved.family,
      useTls,
      sniHost,
      useProxy,
      proxyHost,
      proxyPort,
      connectedAt: now,
      lastActiveAt: now,
      uplinkBytes: out.metrics.bytesSent,
      downlinkBytes: out.metrics.bytesReceived,
      lastPingMs: out.metrics.tlsMs || out.metrics.tcpMs || out.metrics.totalMs,
    };
    activeSessions.set(sessionId, session);

    out.logs.push({
      ts: nowTime(),
      stage: 'INFO',
      message: `Tunnel session active (${out.resolved.ip}:${out.connectPort}) · RTT ${session.lastPingMs}ms`,
    });

    res.json({
      ok: true,
      sessionId,
      target: `${targetHost}:${targetPort}`,
      endpoint: `${out.resolved.ip}:${out.connectPort}`,
      sniHost: useTls ? sniHost || targetHost : null,
      uplinkBytes: session.uplinkBytes,
      downlinkBytes: session.downlinkBytes,
      pingMs: session.lastPingMs,
      metrics: out.metrics,
      statusLine: out.result.statusLine,
      statusCode: out.result.statusCode,
      headers: out.result.headers,
      rawResponse: out.result.rawResponse,
      tlsInfo: out.result.tlsInfo,
      logs: out.logs,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Tunnel connection failed.';
    res.status(400).json({
      ok: false,
      error: message,
      logs: [{ ts: nowTime(), stage: 'ERROR', message }],
    });
  }
});

app.post('/api/tunnel/ping', async (req: Request, res: Response) => {
  try {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
    const session = activeSessions.get(sessionId);
    if (!session) {
      res.status(404).json({ ok: false, error: 'Tunnel session not found or disconnected.' });
      return;
    }

    const start = performance.now();
    const probeBytes = await new Promise<{ sent: number; received: number; latencyMs: number }>(
      (resolve, reject) => {
        const reqBytes = Buffer.from(
          `HEAD / HTTP/1.1\r\nHost: ${session.targetHost}\r\nConnection: close\r\n\r\n`,
          'utf8'
        );
        let received = 0;

        const tcpSock = net.connect({
          host: session.resolvedIp,
          port: session.connectPort,
          family: session.family,
        });
        let activeSock: net.Socket | tls.TLSSocket = tcpSock;

        const timer = setTimeout(() => {
          if (!activeSock.destroyed) activeSock.destroy();
          reject(new Error('Heartbeat ping timed out.'));
        }, 5000);

        tcpSock.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });

        const handleData = (sock: net.Socket | tls.TLSSocket) => {
          sock.on('data', (chunk: Buffer) => {
            received += chunk.length;
            if (received > 0) {
              clearTimeout(timer);
              const latencyMs = Math.max(1, Math.round(performance.now() - start));
              sock.destroy();
              resolve({ sent: reqBytes.length, received, latencyMs });
            }
          });
          sock.on('end', () => {
            clearTimeout(timer);
            const latencyMs = Math.max(1, Math.round(performance.now() - start));
            resolve({ sent: reqBytes.length, received, latencyMs });
          });
        };

        tcpSock.on('connect', () => {
          if (session.useTls) {
            const tlsSock = tls.connect({
              socket: tcpSock,
              servername: session.sniHost || session.targetHost,
              rejectUnauthorized: false,
            });
            activeSock = tlsSock;
            tlsSock.on('error', (err) => {
              clearTimeout(timer);
              reject(err);
            });
            tlsSock.on('secureConnect', () => {
              handleData(tlsSock);
              tlsSock.write(reqBytes);
            });
          } else {
            handleData(tcpSock);
            tcpSock.write(reqBytes);
          }
        });
      }
    );

    session.lastActiveAt = Date.now();
    session.uplinkBytes += probeBytes.sent;
    session.downlinkBytes += probeBytes.received;
    session.lastPingMs = probeBytes.latencyMs;

    res.json({
      ok: true,
      pingMs: probeBytes.latencyMs,
      uplinkBytes: session.uplinkBytes,
      downlinkBytes: session.downlinkBytes,
      logEntry: {
        ts: nowTime(),
        stage: 'INFO',
        message: `Heartbeat RTT ${probeBytes.latencyMs}ms (+${probeBytes.sent}B up / +${probeBytes.received}B down)`,
      },
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Heartbeat failed.',
    });
  }
});

app.post('/api/tunnel/request', async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
    const session = activeSessions.get(sessionId);
    if (!session) {
      res.status(404).json({ ok: false, error: 'Active tunnel session required.' });
      return;
    }

    const method = ['GET', 'HEAD', 'POST', 'OPTIONS'].includes(String(body.method).toUpperCase())
      ? String(body.method).toUpperCase()
      : 'GET';
    const rawPath = typeof body.path === 'string' ? body.path.trim() : '/';
    const cleanPath = (rawPath.startsWith('/') ? rawPath : `/${rawPath}`).replace(/[\r\n]/g, '');

    const start = performance.now();
    const rawReqStr = `${method} ${cleanPath} HTTP/1.1\r\nHost: ${session.targetHost}\r\nUser-Agent: NetCustom-Tunnel/1.0\r\nAccept: */*\r\nConnection: close\r\n\r\n`;
    const reqBuf = Buffer.from(rawReqStr, 'utf8');

    const response = await new Promise<{
      raw: string;
      bytesReceived: number;
      statusLine: string;
      statusCode: number | null;
      latencyMs: number;
    }>((resolve, reject) => {
      const tcpSock = net.connect({
        host: session.resolvedIp,
        port: session.connectPort,
        family: session.family,
      });
      let activeSock: net.Socket | tls.TLSSocket = tcpSock;
      let chunks: Buffer[] = [];
      let totalLen = 0;

      const timer = setTimeout(() => {
        if (!activeSock.destroyed) activeSock.destroy();
        reject(new Error('Tunnel request timed out after 6000ms.'));
      }, 6000);

      const finish = () => {
        clearTimeout(timer);
        if (!activeSock.destroyed) activeSock.destroy();
        const combined = Buffer.concat(chunks);
        const text = combined.toString('utf8', 0, Math.min(combined.length, 16384));
        const firstLine = text.split(/\r?\n/)[0]?.trim() || '';
        const match = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/i.exec(firstLine);
        resolve({
          raw: text,
          bytesReceived: combined.length,
          statusLine: firstLine,
          statusCode: match ? Number(match[1]) : null,
          latencyMs: Math.max(1, Math.round(performance.now() - start)),
        });
      };

      const attachListeners = (sock: net.Socket | tls.TLSSocket) => {
        sock.on('data', (buf: Buffer) => {
          if (totalLen < 65536) {
            chunks.push(buf);
          }
          totalLen += buf.length;
          if (totalLen >= 65536) {
            finish();
          }
        });
        sock.on('end', finish);
      };

      tcpSock.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      tcpSock.on('connect', () => {
        if (session.useTls) {
          const tlsSock = tls.connect({
            socket: tcpSock,
            servername: session.sniHost || session.targetHost,
            rejectUnauthorized: false,
          });
          activeSock = tlsSock;
          tlsSock.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
          tlsSock.on('secureConnect', () => {
            attachListeners(tlsSock);
            tlsSock.write(reqBuf);
          });
        } else {
          attachListeners(tcpSock);
          tcpSock.write(reqBuf);
        }
      });
    });

    session.lastActiveAt = Date.now();
    session.uplinkBytes += reqBuf.length;
    session.downlinkBytes += response.bytesReceived;
    session.lastPingMs = response.latencyMs;

    res.json({
      ok: true,
      statusLine: response.statusLine,
      statusCode: response.statusCode,
      latencyMs: response.latencyMs,
      bytesSent: reqBuf.length,
      bytesReceived: response.bytesReceived,
      uplinkBytes: session.uplinkBytes,
      downlinkBytes: session.downlinkBytes,
      rawResponse: response.raw,
      logEntry: {
        ts: nowTime(),
        stage: 'HTTP',
        message: `${method} ${cleanPath} -> ${response.statusLine || 'Closed'} (${response.latencyMs}ms · ${response.bytesReceived}B down)`,
      },
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Tunnel request failed.',
    });
  }
});

app.post('/api/tunnel/disconnect', (req: Request, res: Response) => {
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
  const session = activeSessions.get(sessionId);
  if (session) {
    activeSessions.delete(sessionId);
    res.json({
      ok: true,
      durationMs: Date.now() - session.connectedAt,
      uplinkBytes: session.uplinkBytes,
      downlinkBytes: session.downlinkBytes,
      logEntry: {
        ts: nowTime(),
        stage: 'INFO',
        message: `Disconnected · Total ↑ ${session.uplinkBytes}B / ↓ ${session.downlinkBytes}B`,
      },
    });
    return;
  }
  res.json({
    ok: true,
    durationMs: 0,
    uplinkBytes: 0,
    downlinkBytes: 0,
    logEntry: {
      ts: nowTime(),
      stage: 'INFO',
      message: 'Tunnel disconnected.',
    },
  });
});

app.post('/api/probe', async (req: Request, res: Response) => {
  const logs: ProbeLogEntry[] = [];
  const log = (stage: ProbeLogEntry['stage'], message: string) => {
    logs.push({ ts: nowTime(), stage, message });
  };

  try {
    const body = req.body ?? {};
    const targetHost = sanitizeHostInput(body.targetHost);
    const targetPort = clampPort(body.targetPort, body.useTls ? 443 : 80);
    const useProxy = Boolean(body.useProxy && typeof body.proxyHost === 'string' && body.proxyHost.trim());
    const proxyHost = useProxy ? sanitizeHostInput(body.proxyHost) : '';
    const proxyPort = useProxy ? clampPort(body.proxyPort, 8080) : targetPort;
    const useTls = Boolean(body.useTls);
    const usePayload = Boolean(body.usePayload);
    const sniHost =
      typeof body.sniHost === 'string' && body.sniHost.trim()
        ? sanitizeHostInput(body.sniHost)
        : targetHost;
    const timeoutMs = clampTimeout(body.timeoutMs, 6000);
    const splitDelayMs = Math.min(Math.max(Number(body.splitDelayMs) || 120, 20), 600);

    if (!validateDomainSyntax(targetHost)) {
      res.status(400).json({ ok: false, error: 'Please provide a valid public target hostname or IP.' });
      return;
    }
    if (useProxy && !validateDomainSyntax(proxyHost)) {
      res.status(400).json({ ok: false, error: 'Invalid or restricted proxy hostname.' });
      return;
    }

    const connectHost = useProxy ? proxyHost : targetHost;
    const connectPort = useProxy ? proxyPort : targetPort;

    log('INFO', `Starting probe to ${targetHost}:${targetPort}${useProxy ? ` via proxy ${proxyHost}:${proxyPort}` : ''}`);
    const resolved = await resolvePublicHost(connectHost);
    log('DNS', `Resolved ${resolved.host} -> ${resolved.ip} (IPv${resolved.family}) in ${resolved.dnsMs}ms`);

    const rawTemplate =
      usePayload && typeof body.payload === 'string' && body.payload.trim()
        ? body.payload
        : `HEAD / HTTP/1.1[crlf]Host: ${targetHost}[crlf]Connection: close[crlf][crlf]`;

    const compiled = compilePayloadTemplate(rawTemplate, targetHost, targetPort);
    const { chunks, hasDelaySplit } = splitPayloadChunks(compiled);
    const previewSent = chunks.join('');

    const totalStart = performance.now();
    let tcpMs = 0;
    let tlsMs = 0;
    let ttfbMs = 0;

    const result = await new Promise<{
      statusLine: string;
      statusCode: number | null;
      headers: Record<string, string>;
      rawResponse: string;
      bytesSent: number;
      bytesReceived: number;
      tlsInfo: Record<string, unknown> | null;
    }>((resolve, reject) => {
      let settled = false;
      let socket: net.Socket | tls.TLSSocket | null = null;
      let responseBuffer = '';
      let firstByteAt = 0;
      let bytesSent = 0;
      let tlsInfo: Record<string, unknown> | null = null;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (socket && !socket.destroyed) socket.destroy();

        const headerEndIdx = responseBuffer.indexOf('\r\n\r\n');
        const headSection = headerEndIdx !== -1 ? responseBuffer.slice(0, headerEndIdx) : responseBuffer;
        const lines = headSection.split(/\r?\n/);
        const statusLine = lines[0]?.trim() || '';
        const statusMatch = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/i.exec(statusLine);
        const statusCode = statusMatch ? Number(statusMatch[1]) : null;
        const headers: Record<string, string> = {};
        for (let i = 1; i < lines.length; i++) {
          const colon = lines[i].indexOf(':');
          if (colon > 0) {
            const key = lines[i].slice(0, colon).trim().toLowerCase();
            const val = lines[i].slice(colon + 1).trim();
            headers[key] = headers[key] ? `${headers[key]}, ${val}` : val;
          }
        }

        resolve({
          statusLine,
          statusCode,
          headers,
          rawResponse: responseBuffer.slice(0, 8192),
          bytesSent,
          bytesReceived: Buffer.byteLength(responseBuffer, 'utf8'),
          tlsInfo,
        });
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        if (socket && !socket.destroyed) socket.destroy();
        reject(err);
      };

      const timer = setTimeout(() => {
        if (responseBuffer.length > 0) {
          log('INFO', `Read timeout reached after ${timeoutMs}ms; returning captured response.`);
          finish();
        } else {
          fail(new Error(`Connection timed out after ${timeoutMs}ms.`));
        }
      }, timeoutMs);

      const sendChunks = async (activeSocket: net.Socket) => {
        try {
          for (let i = 0; i < chunks.length; i++) {
            const chunk = chunks[i];
            if (i > 0) {
              const wait = hasDelaySplit ? splitDelayMs : 40;
              log('PAYLOAD', `Executing split pause (${wait}ms) before chunk #${i + 1}`);
              await new Promise((r) => setTimeout(r, wait));
            }
            if (activeSocket.destroyed) break;
            const buf = Buffer.from(chunk, 'utf8');
            bytesSent += buf.length;
            activeSocket.write(buf);
            log('PAYLOAD', `Sent chunk #${i + 1} (${buf.length} bytes)`);
          }
        } catch (err) {
          log('ERROR', err instanceof Error ? err.message : 'Failed writing payload');
        }
      };

      const tcpStart = performance.now();
      const rawTcp = net.connect({
        host: resolved.ip,
        port: connectPort,
        family: resolved.family,
      });
      socket = rawTcp;

      rawTcp.on('error', (err) => {
        clearTimeout(timer);
        fail(err);
      });

      rawTcp.on('connect', () => {
        tcpMs = Math.round(performance.now() - tcpStart);
        log('TCP', `TCP socket connected to ${resolved.ip}:${connectPort} in ${tcpMs}ms`);

        if (useTls) {
          const tlsStart = performance.now();
          log('TLS', `Initiating TLS handshake (SNI: ${sniHost || targetHost})`);
          const tlsSocket = tls.connect({
            socket: rawTcp,
            servername: sniHost || targetHost,
            rejectUnauthorized: false,
            ALPNProtocols: ['http/1.1'],
          });
          socket = tlsSocket;

          tlsSocket.on('error', (err) => {
            clearTimeout(timer);
            fail(err);
          });

          tlsSocket.on('secureConnect', () => {
            tlsMs = Math.round(performance.now() - tlsStart);
            const cipher = tlsSocket.getCipher();
            const proto = tlsSocket.getProtocol();
            const cert = tlsSocket.getPeerCertificate(false);
            tlsInfo = {
              protocol: proto,
              cipher: cipher?.name ?? 'unknown',
              authorized: tlsSocket.authorized,
              authorizationError: tlsSocket.authorizationError ?? null,
              alpnProtocol: tlsSocket.alpnProtocol || null,
              subjectCN: cert?.subject?.CN ?? null,
              issuerCN: cert?.issuer?.CN ?? cert?.issuer?.O ?? null,
              validTo: cert?.valid_to ?? null,
            };
            log(
              'TLS',
              `TLS established (${proto ?? 'TLS'}, ${cipher?.name ?? 'cipher'}) in ${tlsMs}ms · Cert CN: ${cert?.subject?.CN ?? 'N/A'}`
            );
            void sendChunks(tlsSocket);
          });

          tlsSocket.on('data', (chunk: Buffer) => {
            if (!firstByteAt) {
              firstByteAt = performance.now();
              ttfbMs = Math.round(firstByteAt - totalStart);
              log('HTTP', `First response byte received at ${ttfbMs}ms`);
            }
            responseBuffer += chunk.toString('utf8');
            if (responseBuffer.length >= 16384 || responseBuffer.includes('\r\n\r\n')) {
              // Give a tiny window for body if Content-Length is small, else finish cleanly after headers
              setTimeout(() => {
                clearTimeout(timer);
                finish();
              }, 120);
            }
          });

          tlsSocket.on('end', () => {
            clearTimeout(timer);
            finish();
          });
        } else {
          void sendChunks(rawTcp);
          rawTcp.on('data', (chunk: Buffer) => {
            if (!firstByteAt) {
              firstByteAt = performance.now();
              ttfbMs = Math.round(firstByteAt - totalStart);
              log('HTTP', `First response byte received at ${ttfbMs}ms`);
            }
            responseBuffer += chunk.toString('utf8');
            if (responseBuffer.length >= 16384 || responseBuffer.includes('\r\n\r\n')) {
              setTimeout(() => {
                clearTimeout(timer);
                finish();
              }, 120);
            }
          });

          rawTcp.on('end', () => {
            clearTimeout(timer);
            finish();
          });
        }
      });
    });

    const totalMs = Math.round(performance.now() - totalStart);
    if (result.statusLine) {
      log('HTTP', `Server responded: ${result.statusLine}`);
    } else {
      log('INFO', `Connection closed cleanly (${result.bytesReceived} bytes received).`);
    }

    res.json({
      ok: true,
      target: `${targetHost}:${targetPort}`,
      endpoint: `${resolved.ip}:${connectPort}`,
      sniHost: useTls ? sniHost || targetHost : null,
      metrics: {
        dnsMs: resolved.dnsMs,
        tcpMs,
        tlsMs,
        ttfbMs,
        totalMs,
        bytesSent: result.bytesSent,
        bytesReceived: result.bytesReceived,
      },
      compiledPayload: previewSent,
      statusLine: result.statusLine,
      statusCode: result.statusCode,
      headers: result.headers,
      rawResponse: result.rawResponse,
      tlsInfo: result.tlsInfo,
      logs,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Probe failed.';
    log('ERROR', message);
    res.status(400).json({
      ok: false,
      error: message,
      logs,
    });
  }
});

app.post('/api/host-check', async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const rawHosts = Array.isArray(body.hosts) ? body.hosts : [];
    const hosts = rawHosts
      .filter((h: unknown): h is string => typeof h === 'string' && h.trim().length > 0)
      .map((h: string) => h.trim())
      .slice(0, 10);

    if (hosts.length === 0) {
      res.status(400).json({ ok: false, error: 'Provide at least one host or URL to check.' });
      return;
    }

    const method = ['HEAD', 'GET', 'OPTIONS'].includes(String(body.method).toUpperCase())
      ? String(body.method).toUpperCase()
      : 'HEAD';
    const customHostHeader =
      typeof body.customHostHeader === 'string' && body.customHostHeader.trim()
        ? sanitizeHostInput(body.customHostHeader)
        : '';
    const userAgent =
      typeof body.userAgent === 'string' && body.userAgent.trim()
        ? body.userAgent.trim().slice(0, 180)
        : 'NetCustom-HostChecker/1.0';
    const timeoutMs = clampTimeout(body.timeoutMs, 5000);

    const results = await Promise.all(
      hosts.map(async (rawEntry: string) => {
        const start = performance.now();
        try {
          const isHttps = rawEntry.toLowerCase().startsWith('https://') || !rawEntry.toLowerCase().startsWith('http://');
          const cleanUrl = /^https?:\/\//i.test(rawEntry) ? rawEntry : `https://${rawEntry}`;
          const parsed = new URL(cleanUrl);
          const hostname = sanitizeHostInput(parsed.hostname);
          const port = parsed.port ? clampPort(parsed.port, isHttps ? 443 : 80) : parsed.protocol === 'https:' ? 443 : 80;
          const reqPath = `${parsed.pathname || '/'}${parsed.search || ''}`;

          const resolved = await resolvePublicHost(hostname);
          const hostHeader = customHostHeader || parsed.host;

          const checkResult = await new Promise<{
            statusCode: number;
            statusMessage: string;
            server: string;
            location: string;
            cdnHint: string;
            tlsProtocol: string | null;
          }>((resolve, reject) => {
            const transport = parsed.protocol === 'https:' ? https : http;
            const requestOptions: https.RequestOptions = {
              host: resolved.ip,
              port,
              path: reqPath,
              method,
              timeout: timeoutMs,
              headers: {
                Host: hostHeader,
                'User-Agent': userAgent,
                Accept: '*/*',
                Connection: 'close',
              },
              ...(parsed.protocol === 'https:'
                ? {
                    servername: customHostHeader || hostname,
                    rejectUnauthorized: false,
                  }
                : {}),
            };

            const clientReq = transport.request(requestOptions, (clientRes) => {
              const serverHeader = String(clientRes.headers['server'] ?? '');
              const location = String(clientRes.headers['location'] ?? '');
              let cdnHint = 'Direct';
              if (clientRes.headers['cf-ray'] || /cloudflare/i.test(serverHeader)) cdnHint = 'Cloudflare';
              else if (clientRes.headers['x-amz-cf-id'] || /cloudfront/i.test(serverHeader)) cdnHint = 'CloudFront';
              else if (clientRes.headers['x-served-by'] || /fastly/i.test(serverHeader)) cdnHint = 'Fastly';
              else if (/akamai/i.test(serverHeader)) cdnHint = 'Akamai';
              else if (clientRes.headers['via']) cdnHint = String(clientRes.headers['via']).slice(0, 28);

              const sock = clientRes.socket as tls.TLSSocket;
              const tlsProtocol = typeof sock?.getProtocol === 'function' ? sock.getProtocol() : null;

              clientRes.resume();
              resolve({
                statusCode: clientRes.statusCode ?? 0,
                statusMessage: clientRes.statusMessage ?? '',
                server: serverHeader || 'Unknown',
                location,
                cdnHint,
                tlsProtocol,
              });
            });

            clientReq.on('timeout', () => {
              clientReq.destroy(new Error(`Timeout after ${timeoutMs}ms`));
            });
            clientReq.on('error', reject);
            clientReq.end();
          });

          return {
            input: rawEntry,
            host: hostname,
            ip: resolved.ip,
            port,
            ok: true,
            latencyMs: Math.round(performance.now() - start),
            ...checkResult,
          };
        } catch (err) {
          return {
            input: rawEntry,
            host: sanitizeHostInput(rawEntry),
            ip: '-',
            port: 0,
            ok: false,
            latencyMs: Math.round(performance.now() - start),
            statusCode: 0,
            statusMessage: err instanceof Error ? err.message : 'Request failed',
            server: '-',
            location: '',
            cdnHint: '-',
            tlsProtocol: null,
          };
        }
      })
    );

    res.json({ ok: true, results });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Host check failed.' });
  }
});

app.post('/api/ssl-inspect', async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const connectHost = sanitizeHostInput(body.connectHost);
    const port = clampPort(body.port, 443);
    const sniHost =
      typeof body.sniHost === 'string' && body.sniHost.trim()
        ? sanitizeHostInput(body.sniHost)
        : connectHost;
    const timeoutMs = clampTimeout(body.timeoutMs, 6000);

    if (!validateDomainSyntax(connectHost)) {
      res.status(400).json({ ok: false, error: 'Please provide a valid public host or IP.' });
      return;
    }

    const resolved = await resolvePublicHost(connectHost);
    const start = performance.now();

    const inspection = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const socket = tls.connect({
        host: resolved.ip,
        port,
        servername: sniHost,
        rejectUnauthorized: false,
        ALPNProtocols: ['h2', 'http/1.1'],
      });

      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`TLS handshake timed out after ${timeoutMs}ms.`));
      }, timeoutMs);

      socket.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      socket.on('secureConnect', () => {
        clearTimeout(timer);
        const handshakeMs = Math.round(performance.now() - start);
        const cert = socket.getPeerCertificate(false);
        const cipher = socket.getCipher();
        const data = {
          ip: resolved.ip,
          port,
          sniHost,
          dnsMs: resolved.dnsMs,
          handshakeMs,
          protocol: socket.getProtocol(),
          alpnProtocol: socket.alpnProtocol || 'none',
          cipher: cipher?.name ?? 'unknown',
          cipherVersion: cipher?.version ?? '',
          authorized: socket.authorized,
          authorizationError: socket.authorizationError ?? null,
          certificate: cert
            ? {
                subjectCN: cert.subject?.CN ?? null,
                subjectOrg: cert.subject?.O ?? null,
                issuerCN: cert.issuer?.CN ?? null,
                issuerOrg: cert.issuer?.O ?? null,
                validFrom: cert.valid_from ?? null,
                validTo: cert.valid_to ?? null,
                fingerprint256: cert.fingerprint256 ?? null,
                bits: cert.bits ?? null,
                subjectAltName: cert.subjectaltname ?? null,
              }
            : null,
        };
        socket.end();
        resolve(data);
      });
    });

    res.json({ ok: true, inspection });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'TLS inspection failed.' });
  }
});

app.post('/api/dns-lookup', async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const domain = sanitizeHostInput(body.domain);
    if (!validateDomainSyntax(domain) || net.isIP(domain) !== 0) {
      res.status(400).json({ ok: false, error: 'Provide a valid public domain name (not an IP).' });
      return;
    }

    const resolverIp = typeof body.resolver === 'string' ? body.resolver.trim() : '';
    const dnsClient = new dns.promises.Resolver();
    if (resolverIp) {
      if (net.isIP(resolverIp) === 0 || isPrivateOrReservedIp(resolverIp)) {
        res.status(400).json({ ok: false, error: 'Custom DNS resolver must be a public IP address.' });
        return;
      }
      dnsClient.setServers([resolverIp]);
    }

    const start = performance.now();
    const safeResolve = async <T>(fn: () => Promise<T>): Promise<T | null> => {
      try {
        return await fn();
      } catch {
        return null;
      }
    };

    const [a, aaaa, cname, ns, txt, mx] = await Promise.all([
      safeResolve(() => dnsClient.resolve4(domain)),
      safeResolve(() => dnsClient.resolve6(domain)),
      safeResolve(() => dnsClient.resolveCname(domain)),
      safeResolve(() => dnsClient.resolveNs(domain)),
      safeResolve(() => dnsClient.resolveTxt(domain)),
      safeResolve(() => dnsClient.resolveMx(domain)),
    ]);

    res.json({
      ok: true,
      domain,
      resolver: resolverIp || 'System Default',
      latencyMs: Math.round(performance.now() - start),
      records: {
        A: a ?? [],
        AAAA: aaaa ?? [],
        CNAME: cname ?? [],
        NS: ns ?? [],
        TXT: (txt ?? []).map((parts) => parts.join('')),
        MX: (mx ?? []).map((entry) => `${entry.priority} ${entry.exchange}`),
      },
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'DNS lookup failed.' });
  }
});

const KIT_ALLOWLIST: { id: string; category: 'android' | 'vps'; label: string; relPath: string }[] = [
  { id: 'vpn-service', category: 'android', label: 'NetCustomVpnService.kt', relPath: 'native-kit/android/NetCustomVpnService.kt' },
  { id: 'main-activity', category: 'android', label: 'MainActivity.kt', relPath: 'native-kit/android/MainActivity.kt' },
  { id: 'manifest', category: 'android', label: 'AndroidManifest.xml', relPath: 'native-kit/android/AndroidManifest.xml' },
  { id: 'gradle', category: 'android', label: 'build.gradle.kts', relPath: 'native-kit/android/build.gradle.kts' },
  { id: 'setup-vps', category: 'vps', label: 'setup-vps.sh', relPath: 'deploy/setup-vps.sh' },
  { id: 'xray-config', category: 'vps', label: 'xray-config.json', relPath: 'deploy/xray-config.json' },
  { id: 'nginx-ws', category: 'vps', label: 'nginx-ws.conf', relPath: 'deploy/nginx-ws.conf' },
];

app.get('/api/kit-files', async (_req: Request, res: Response) => {
  try {
    const files = await Promise.all(
      KIT_ALLOWLIST.map(async (item) => {
        const absPath = path.resolve(__dirname, item.relPath);
        const content = await fs.readFile(absPath, 'utf8');
        return {
          id: item.id,
          category: item.category,
          label: item.label,
          path: item.relPath,
          content,
        };
      })
    );
    res.json({ ok: true, files });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to load native & VPS kit files.',
    });
  }
});

// ---------------------------------------------------------------------------
// Server-Side Gemini AI Integration
// ---------------------------------------------------------------------------

const GEMINI_MODEL = 'gemini-4-hydrogen';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error(
      'Gemini API key is not configured. Check your key in Settings > Secrets.'
    ) as Error & { statusCode?: number; isMissingKey?: boolean };
    err.statusCode = 503;
    err.isMissingKey = true;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseGeminiError(err: unknown): { status: number; message: string; isMissingKey: boolean } {
  const isMissingKey = Boolean((err as { isMissingKey?: unknown })?.isMissingKey);
  let rawMessage = err instanceof Error ? err.message : 'Gemini AI request failed.';

  if (rawMessage.startsWith('{')) {
    try {
      const parsedJson = JSON.parse(rawMessage) as { error?: { message?: string; code?: number } };
      if (parsedJson?.error?.message) {
        rawMessage = parsedJson.error.message;
      }
    } catch {
      // Keep original rawMessage
    }
  }

  const statusHint =
    typeof (err as { statusCode?: unknown })?.statusCode === 'number'
      ? Number((err as { statusCode?: unknown }).statusCode)
      : typeof (err as { status?: unknown })?.status === 'number'
        ? Number((err as { status?: unknown }).status)
        : 0;

  if (isMissingKey) {
    return { status: 503, message: rawMessage, isMissingKey: true };
  }
  if (/API_KEY_INVALID|API key not valid/i.test(rawMessage) || statusHint === 400) {
    return {
      status: 400,
      message: 'Gemini API key appears invalid. Please verify it in Settings > Secrets.',
      isMissingKey: false,
    };
  }
  if (/PERMISSION_DENIED/i.test(rawMessage) || statusHint === 403) {
    return {
      status: 403,
      message: 'Gemini API permission denied. Please check your key in Settings > Secrets.',
      isMissingKey: false,
    };
  }
  if (/RESOURCE_EXHAUSTED|quota/i.test(rawMessage) || statusHint === 429) {
    return {
      status: 429,
      message: 'Gemini API quota exceeded. Please wait briefly or check your Settings > Secrets quota.',
      isMissingKey: false,
    };
  }
  if (/NOT_FOUND/i.test(rawMessage) || statusHint === 404) {
    return {
      status: 404,
      message: `Requested Gemini model (${GEMINI_MODEL}) was not found.`,
      isMissingKey: false,
    };
  }
  if (statusHint === 503 || /UNAVAILABLE|high demand/i.test(rawMessage)) {
    return {
      status: 503,
      message: rawMessage,
      isMissingKey: false,
    };
  }

  return {
    status: statusHint >= 400 && statusHint < 600 ? statusHint : 500,
    message: rawMessage,
    isMissingKey: false,
  };
}

async function runWithGeminiRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const parsed = parseGeminiError(err);
    if (parsed.status >= 500 && !parsed.isMissingKey) {
      await new Promise((r) => setTimeout(r, 700));
      return await fn();
    }
    throw err;
  }
}

const VALID_TUNNEL_MODES = new Set([
  'ssh_payload',
  'ssl_sni',
  'ws_ssl',
  'slowdns',
  'v2ray',
]);

const VALID_V2RAY_NETWORKS = new Set(['ws', 'tcp', 'grpc', 'h2']);

function normalizeTunnelMode(raw: unknown): 'ssh_payload' | 'ssl_sni' | 'ws_ssl' | 'slowdns' | 'v2ray' {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (VALID_TUNNEL_MODES.has(val)) {
    return val as 'ssh_payload' | 'ssl_sni' | 'ws_ssl' | 'slowdns' | 'v2ray';
  }
  return 'ws_ssl';
}

function normalizeV2rayNetwork(raw: unknown): 'ws' | 'tcp' | 'grpc' | 'h2' {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (VALID_V2RAY_NETWORKS.has(val)) {
    return val as 'ws' | 'tcp' | 'grpc' | 'h2';
  }
  return 'ws';
}

app.post('/api/ai/generate-config', async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt || prompt.length > 4000) {
      res.status(400).json({
        ok: false,
        error: 'Provide a description or pasted SSHOcean/Kofnet/VPS account details (up to 4000 chars).',
      });
      return;
    }

    const currentProfile = body.currentProfile && typeof body.currentProfile === 'object' ? body.currentProfile : null;
    const ai = getGeminiClient();

    const contextText = currentProfile
      ? `\n\nActive profile context for reference:\n${JSON.stringify({
          name: currentProfile.name,
          mode: currentProfile.mode,
          targetHost: currentProfile.targetHost,
          targetPort: currentProfile.targetPort,
          sniHost: currentProfile.sniHost,
          useTls: currentProfile.useTls,
          usePayload: currentProfile.usePayload,
          useProxy: currentProfile.useProxy,
        })}`
      : '';

    const response: GenerateContentResponse = await runWithGeminiRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `User request or pasted account:\n${prompt}${contextText}`,
        config: {
          systemInstruction:
            'You are a senior network tunnel engineer for NetCustom (an HTTP Custom & NPV Tunnel client). ' +
            'Convert the user request or pasted SSHOcean / Kofnet / FastSSH / V2Ray / VPS details into a valid NetCustom tunnel configuration JSON object. ' +
            'Rules: ' +
            '1) mode must be one of: ssh_payload, ssl_sni, ws_ssl, slowdns, v2ray. ' +
            '2) For HTTP injection payload, use standard NetCustom macros: [crlf], [host], [host_port], [protocol], [ua], [split], [delay_split]. End HTTP payloads with [crlf][crlf]. ' +
            '3) Never invent private/loopback IPs (127.0.0.1, 10.x, 192.168.x). Use exact host/domain/port/credentials from user input when provided, or reputable public demo targets like cloudflare.com / httpbin.org if the user only asks for a template without a server. ' +
            '4) Leave sshUsername, sshPassword, v2rayUuid, slowDnsNameserver, slowDnsPubKey, and proxyHost as empty strings unless explicitly supplied by the user. ' +
            '5) Keep summary concise (1-2 sentences, under 35 words).',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING, description: 'Short descriptive profile name.' },
              mode: { type: Type.STRING, description: 'One of ssh_payload, ssl_sni, ws_ssl, slowdns, v2ray.' },
              targetHost: { type: Type.STRING, description: 'Public server hostname or IP.' },
              targetPort: { type: Type.INTEGER, description: 'TCP port 1-65535.' },
              sniHost: { type: Type.STRING, description: 'TLS SNI / bug hostname, or empty.' },
              proxyHost: { type: Type.STRING, description: 'Remote proxy host if useProxy is true, else empty.' },
              proxyPort: { type: Type.INTEGER, description: 'Remote proxy port, default 8080.' },
              useTls: { type: Type.BOOLEAN },
              usePayload: { type: Type.BOOLEAN },
              useProxy: { type: Type.BOOLEAN },
              payload: { type: Type.STRING, description: 'HTTP Custom payload template with [crlf] macros.' },
              sshUsername: { type: Type.STRING },
              sshPassword: { type: Type.STRING },
              v2rayUuid: { type: Type.STRING },
              v2rayNetwork: { type: Type.STRING, description: 'ws, tcp, grpc, or h2.' },
              v2rayPath: { type: Type.STRING },
              v2rayHostHeader: { type: Type.STRING },
              slowDnsNameserver: { type: Type.STRING },
              slowDnsPubKey: { type: Type.STRING },
              slowDnsResolver: { type: Type.STRING },
              notes: { type: Type.STRING },
              summary: { type: Type.STRING, description: 'Brief explanation of generated config.' },
            },
            required: [
              'name',
              'mode',
              'targetHost',
              'targetPort',
              'useTls',
              'usePayload',
              'useProxy',
              'payload',
              'summary',
            ],
          },
        },
      })
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ ok: false, error: 'Gemini returned an empty response.' });
      return;
    }

    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const cleanTargetHost = sanitizeHostInput(parsed.targetHost) || 'cloudflare.com';
    const cleanProxyHost = sanitizeHostInput(parsed.proxyHost);
    const cleanSniHost = sanitizeHostInput(parsed.sniHost) || cleanTargetHost;
    const mode = normalizeTunnelMode(parsed.mode);
    const useTls = Boolean(parsed.useTls);

    const config = {
      name: String(parsed.name || 'AI Tunnel Config').slice(0, 64),
      mode,
      targetHost: validateDomainSyntax(cleanTargetHost) ? cleanTargetHost : 'cloudflare.com',
      targetPort: clampPort(parsed.targetPort, useTls ? 443 : 80),
      sniHost: validateDomainSyntax(cleanSniHost) ? cleanSniHost : '',
      proxyHost: validateDomainSyntax(cleanProxyHost) ? cleanProxyHost : '',
      proxyPort: clampPort(parsed.proxyPort, 8080),
      useTls,
      usePayload: Boolean(parsed.usePayload),
      useProxy: Boolean(parsed.useProxy && cleanProxyHost && validateDomainSyntax(cleanProxyHost)),
      payload:
        typeof parsed.payload === 'string' && parsed.payload.trim()
          ? parsed.payload.trim().slice(0, 2000)
          : 'GET / HTTP/1.1[crlf]Host: [host][crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf][crlf]',
      sshUsername: typeof parsed.sshUsername === 'string' ? parsed.sshUsername.slice(0, 128) : '',
      sshPassword: typeof parsed.sshPassword === 'string' ? parsed.sshPassword.slice(0, 128) : '',
      v2rayUuid: typeof parsed.v2rayUuid === 'string' ? parsed.v2rayUuid.slice(0, 128) : '',
      v2rayNetwork: normalizeV2rayNetwork(parsed.v2rayNetwork),
      v2rayPath: typeof parsed.v2rayPath === 'string' && parsed.v2rayPath.trim() ? parsed.v2rayPath.trim().slice(0, 180) : '/',
      v2rayHostHeader:
        typeof parsed.v2rayHostHeader === 'string' ? sanitizeHostInput(parsed.v2rayHostHeader) : '',
      slowDnsNameserver:
        typeof parsed.slowDnsNameserver === 'string' ? sanitizeHostInput(parsed.slowDnsNameserver) : '',
      slowDnsPubKey: typeof parsed.slowDnsPubKey === 'string' ? parsed.slowDnsPubKey.trim().slice(0, 256) : '',
      slowDnsResolver:
        typeof parsed.slowDnsResolver === 'string' && parsed.slowDnsResolver.trim()
          ? parsed.slowDnsResolver.trim().slice(0, 64)
          : '1.1.1.1',
      notes: typeof parsed.notes === 'string' ? parsed.notes.slice(0, 180) : 'Generated by NetCustom AI',
    };

    res.json({
      ok: true,
      config,
      summary: typeof parsed.summary === 'string' ? parsed.summary : 'Configuration generated.',
    });
  } catch (err) {
    const info = parseGeminiError(err);
    res.status(info.status).json({ ok: false, error: info.message });
  }
});

app.post('/api/ai/diagnose', async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const profile = body.profile && typeof body.profile === 'object' ? body.profile : {};
    const session = body.session && typeof body.session === 'object' ? body.session : {};

    const ai = getGeminiClient();

    const safeProfile = {
      name: profile.name,
      mode: profile.mode,
      targetHost: profile.lockedFields?.hostAndSni ? '[locked]' : profile.targetHost,
      targetPort: profile.targetPort,
      sniHost: profile.lockedFields?.hostAndSni ? '[locked]' : profile.sniHost,
      useTls: profile.useTls,
      usePayload: profile.usePayload,
      useProxy: profile.useProxy,
      proxyHost: profile.lockedFields?.hostAndSni ? '[locked]' : profile.proxyHost,
      proxyPort: profile.proxyPort,
      payload: profile.lockedFields?.payload ? '[locked]' : profile.payload,
      v2rayNetwork: profile.v2rayNetwork,
      v2rayPath: profile.v2rayPath,
    };

    const rawLogs = Array.isArray(session.logs) ? session.logs.slice(-40) : [];
    const safeSession = {
      status: session.status,
      errorMessage: session.errorMessage,
      target: session.target,
      endpoint: session.endpoint,
      pingMs: session.pingMs,
      statusLine: session.statusLine,
      headers: session.headers,
      tlsInfo: session.tlsInfo,
      rawResponseSnippet:
        typeof session.rawResponse === 'string' ? session.rawResponse.slice(0, 1200) : '',
      logs: rawLogs,
    };

    const response: GenerateContentResponse = await runWithGeminiRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Diagnose this NetCustom tunnel session:\nProfile:\n${JSON.stringify(
          safeProfile,
          null,
          2
        )}\n\nSession & Logs:\n${JSON.stringify(safeSession, null, 2)}`,
        config: {
          systemInstruction:
            'You are a network diagnostics engineer analyzing real DNS, TCP, TLS/SNI, and HTTP payload socket logs in NetCustom. ' +
            'Identify whether the tunnel connection succeeded, stalled, hit a wrong port/TLS mismatch, SNI issue, 400/403/502 proxy error, or missing HTTPcrlf termination. ' +
            'Provide a concise rootCause and 2 to 4 concrete troubleshooting steps. ' +
            'If a specific config fix (port, TLS toggle, SNI, mode, or HTTP payload) would resolve an issue and fields are not [locked], set suggestedPatch.applyAvailable=true and populate the patch fields; otherwise set applyAvailable=false.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING, description: 'Short 4-8 word diagnostic summary.' },
              severity: { type: Type.STRING, description: 'One of: healthy, warning, error.' },
              rootCause: { type: Type.STRING, description: 'Concise 1-2 sentence explanation.' },
              steps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2 to 4 short actionable recommendations.',
              },
              suggestedPatch: {
                type: Type.OBJECT,
                properties: {
                  applyAvailable: { type: Type.BOOLEAN },
                  reason: { type: Type.STRING },
                  mode: { type: Type.STRING },
                  targetPort: { type: Type.INTEGER },
                  sniHost: { type: Type.STRING },
                  useTls: { type: Type.BOOLEAN },
                  usePayload: { type: Type.BOOLEAN },
                  payload: { type: Type.STRING },
                },
                required: ['applyAvailable', 'reason'],
              },
            },
            required: ['headline', 'severity', 'rootCause', 'steps', 'suggestedPatch'],
          },
        },
      })
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ ok: false, error: 'Gemini returned an empty diagnostic response.' });
      return;
    }

    const diagnosis = JSON.parse(rawText) as Record<string, unknown>;
    res.json({ ok: true, diagnosis });
  } catch (err) {
    const info = parseGeminiError(err);
    res.status(info.status).json({ ok: false, error: info.message });
  }
});

app.post('/api/ai/chat', async (req: Request, res: Response) => {
  try {
    const body = req.body ?? {};
    const messages: unknown[] = Array.isArray(body.messages) ? body.messages : [];
    const cleanedMessages: { role: string; text: string }[] = messages
      .filter(
        (m: unknown): m is { role: string; text: string } =>
          Boolean(m) &&
          typeof m === 'object' &&
          typeof (m as { text?: unknown }).text === 'string' &&
          (m as { text: string }).text.trim().length > 0
      )
      .slice(-12);

    if (cleanedMessages.length === 0) {
      res.status(400).json({ ok: false, error: 'Enter a message to ask the AI assistant.' });
      return;
    }

    const profile = body.profile && typeof body.profile === 'object' ? body.profile : null;
    const session = body.session && typeof body.session === 'object' ? body.session : null;

    const systemContext = [
      'You are the built-in NetCustom AI Tunnel Assistant inside a real networking & HTTP/TLS/V2Ray/SSH tunnel app.',
      'Help the user with HTTP Custom payloads ([crlf], [split], [host], [ua]), SNI/bug-host setup, SSHOcean / Kofnet / FastSSH accounts, SlowDNS (DNSTT), V2Ray/Xray WebSocket TLS, .ncfg export/locking, and diagnosing connection failures.',
      'Keep answers crisp, practical, and under 180 words unless the user explicitly asks for a full config or script.',
      'Never ask the user for API keys or mention internal server environment details.',
    ];

    if (profile) {
      systemContext.push(
        `Active Profile: ${JSON.stringify({
          name: profile.name,
          mode: profile.mode,
          targetHost: profile.lockedFields?.hostAndSni ? '[locked]' : profile.targetHost,
          targetPort: profile.targetPort,
          sniHost: profile.lockedFields?.hostAndSni ? '[locked]' : profile.sniHost,
          useTls: profile.useTls,
          usePayload: profile.usePayload,
          useProxy: profile.useProxy,
        })}`
      );
    }

    if (session) {
      systemContext.push(
        `Current Session: ${JSON.stringify({
          status: session.status,
          pingMs: session.pingMs,
          statusLine: session.statusLine,
          errorMessage: session.errorMessage,
          recentLogs: Array.isArray(session.logs) ? session.logs.slice(-8) : [],
        })}`
      );
    }

    const ai = getGeminiClient();
    const history = cleanedMessages.slice(0, -1).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.text.slice(0, 3000) }],
    }));
    const latest = cleanedMessages[cleanedMessages.length - 1];

    const response: GenerateContentResponse = await runWithGeminiRetry(async () => {
      const chat = ai.chats.create({
        model: GEMINI_MODEL,
        history,
        config: {
          systemInstruction: systemContext.join('\n'),
        },
      });
      return await chat.sendMessage({ message: latest.text.slice(0, 3000) });
    });

    const reply = (response.text ?? '').trim();
    if (!reply) {
      res.status(502).json({ ok: false, error: 'Gemini returned an empty reply.' });
      return;
    }

    res.json({ ok: true, reply });
  } catch (err) {
    const info = parseGeminiError(err);
    res.status(info.status).json({ ok: false, error: info.message });
  }
});

// ---------------------------------------------------------------------------
// Dev Vite Middleware / Prod Static Serving
// ---------------------------------------------------------------------------

async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NetCustom server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
