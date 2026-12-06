import { useState } from 'react';
import { ShieldCheck, Globe, ArrowUpRight } from 'lucide-react';
import type { DnsLookupResult, SslInspection } from '../types/network';

interface SslDnsViewProps {
  onSendToInjector: (host: string, port: number, useTls: boolean, sni?: string) => void;
}

export function SslDnsView({ onSendToInjector }: SslDnsViewProps) {
  // SSL / SNI state
  const [connectHost, setConnectHost] = useState('cloudflare.com');
  const [sslPort, setSslPort] = useState(443);
  const [sniHost, setSniHost] = useState('cloudflare.com');
  const [sslLoading, setSslLoading] = useState(false);
  const [sslError, setSslError] = useState<string | null>(null);
  const [sslResult, setSslResult] = useState<SslInspection | null>(null);

  // DNS / SlowDNS state
  const [dnsDomain, setDnsDomain] = useState('cloudflare.com');
  const [resolver, setResolver] = useState('1.1.1.1');
  const [dnsLoading, setDnsLoading] = useState(false);
  const [dnsError, setDnsError] = useState<string | null>(null);
  const [dnsResult, setDnsResult] = useState<DnsLookupResult | null>(null);

  const runSslCheck = async () => {
    setSslLoading(true);
    setSslError(null);
    try {
      const resp = await fetch('/api/ssl-inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connectHost,
          port: sslPort,
          sniHost,
        }),
      });
      const data = await resp.json();
      if (!data.ok) {
        setSslError(data.error || 'TLS handshake failed.');
      } else {
        setSslResult(data.inspection as SslInspection);
      }
    } catch (err) {
      setSslError(err instanceof Error ? err.message : 'TLS inspection error.');
    } finally {
      setSslLoading(false);
    }
  };

  const runDnsLookup = async () => {
    setDnsLoading(true);
    setDnsError(null);
    try {
      const resp = await fetch('/api/dns-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domain: dnsDomain,
          resolver: resolver.trim() || undefined,
        }),
      });
      const data = await resp.json();
      if (!data.ok) {
        setDnsError(data.error || 'DNS lookup failed.');
      } else {
        setDnsResult(data as DnsLookupResult);
      }
    } catch (err) {
      setDnsError(err instanceof Error ? err.message : 'DNS query error.');
    } finally {
      setDnsLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <h1 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
          SSL / SNI &amp; DNS Inspector
        </h1>
        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
          Test custom SNI handshakes against TLS endpoints and query NS, TXT, and A/AAAA records for DNS tunneling setups.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* Left: SSL / SNI Inspector */}
        <div className="flex flex-col gap-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800/90 dark:bg-[#121216]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-red-500" />
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                TLS / SNI Handshake Tester
              </h2>
            </div>
            {sslResult && (
              <button
                type="button"
                onClick={() =>
                  onSendToInjector(connectHost, sslPort, true, sniHost)
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-500 whitespace-nowrap shrink-0 dark:text-red-400"
              >
                Send to Injector
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="sm:col-span-3">
              <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Connect Host or IP
              </label>
              <input
                type="text"
                value={connectHost}
                onChange={(e) => setConnectHost(e.target.value)}
                placeholder="cloudflare.com"
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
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
                value={sslPort}
                onChange={(e) => setSslPort(Number(e.target.value) || 443)}
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs tabular-nums text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              />
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                SNI Servername (Spoof / Bug Host)
              </label>
              <input
                type="text"
                value={sniHost}
                onChange={(e) => setSniHost(e.target.value)}
                placeholder="sni.example.com"
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              />
            </div>
            <button
              type="button"
              onClick={runSslCheck}
              disabled={sslLoading || !connectHost.trim()}
              className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-xs shadow-red-600/20 transition-colors hover:bg-red-500 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {sslLoading ? 'Inspecting...' : 'Inspect TLS'}
            </button>
          </div>

          {sslError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {sslError}
            </div>
          )}

          {sslLoading ? (
            <div className="space-y-2 py-4">
              <div className="h-4 w-3/4 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
            </div>
          ) : sslResult ? (
            <div className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {[
                ['Resolved Endpoint', `${sslResult.ip}:${sslResult.port}`],
                [
                  'Timing',
                  `DNS ${sslResult.dnsMs}ms · Handshake ${sslResult.handshakeMs}ms`,
                ],
                ['TLS Version', sslResult.protocol ?? 'Unknown'],
                ['Cipher Suite', sslResult.cipher],
                ['ALPN Protocol', sslResult.alpnProtocol],
                [
                  'Verification',
                  sslResult.authorized
                    ? 'Trusted Certificate'
                    : `Mismatch / Untrusted (${sslResult.authorizationError ?? 'error'})`,
                ],
                ['Subject CN', sslResult.certificate?.subjectCN ?? 'N/A'],
                [
                  'Issuer',
                  sslResult.certificate?.issuerCN ??
                    sslResult.certificate?.issuerOrg ??
                    'N/A',
                ],
                ['Valid Until', sslResult.certificate?.validTo ?? 'N/A'],
                ['SANs', sslResult.certificate?.subjectAltName ?? 'N/A'],
              ].map(([k, v]) => (
                <div key={k} className="grid grid-cols-12 gap-2 px-3 py-2 text-xs">
                  <span className="col-span-4 font-medium text-zinc-500 dark:text-zinc-400">
                    {k}
                  </span>
                  <span className="col-span-8 break-all font-mono text-zinc-900 dark:text-zinc-100">
                    {v}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Run Inspect TLS to verify whether an endpoint accepts your custom SNI servername.
            </p>
          )}
        </div>

        {/* Right: DNS & SlowDNS Record Lookup */}
        <div className="flex flex-col gap-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800/90 dark:bg-[#121216]">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-red-500" />
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              DNS &amp; SlowDNS Record Lookup
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-6">
              <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Domain Name
              </label>
              <input
                type="text"
                value={dnsDomain}
                onChange={(e) => setDnsDomain(e.target.value)}
                placeholder="cloudflare.com"
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              />
            </div>

            <div className="sm:col-span-4">
              <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Resolver IP
              </label>
              <select
                value={resolver}
                onChange={(e) => setResolver(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-900 focus:border-red-500 focus:outline-none dark:border-zinc-700 dark:bg-[#09090B] dark:text-zinc-100"
              >
                <option value="1.1.1.1">1.1.1.1 (Cloudflare)</option>
                <option value="8.8.8.8">8.8.8.8 (Google)</option>
                <option value="9.9.9.9">9.9.9.9 (Quad9)</option>
                <option value="">System Default</option>
              </select>
            </div>

            <div className="flex items-end sm:col-span-2">
              <button
                type="button"
                onClick={runDnsLookup}
                disabled={dnsLoading || !dnsDomain.trim()}
                className="w-full rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white shadow-xs shadow-red-600/20 transition-colors hover:bg-red-500 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {dnsLoading ? '...' : 'Resolve'}
              </button>
            </div>
          </div>

          {dnsError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {dnsError}
            </div>
          )}

          {dnsLoading ? (
            <div className="space-y-2 py-4">
              <div className="h-4 w-2/3 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
              <div className="h-4 w-5/6 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
            </div>
          ) : dnsResult ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>
                  Resolver: <span className="font-mono">{dnsResult.resolver}</span>
                </span>
                <span className="font-mono tabular-nums">
                  {dnsResult.latencyMs}ms
                </span>
              </div>
              <div className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                {(Object.entries(dnsResult.records) as [string, string[]][]).map(
                  ([type, values]) => (
                    <div
                      key={type}
                      className="grid grid-cols-12 gap-2 px-3 py-2 text-xs"
                    >
                      <span className="col-span-2 font-mono font-semibold text-zinc-600 dark:text-zinc-400">
                        {type}
                      </span>
                      <div className="col-span-10 space-y-1 font-mono text-zinc-900 dark:text-zinc-100">
                        {values.length > 0 ? (
                          values.map((v, i) => (
                            <div key={i} className="break-all">
                              {v}
                            </div>
                          ))
                        ) : (
                          <span className="text-zinc-400 dark:text-zinc-600">
                            No records
                          </span>
                        )}
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>
          ) : (
            <p className="py-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Query A, AAAA, CNAME, NS, TXT, and MX records to verify nameserver delegation.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
