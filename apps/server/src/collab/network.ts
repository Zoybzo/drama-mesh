import os from 'node:os';
import QRCode from 'qrcode';
import type { NetworkAddress, NetworkInfo } from '@drama-mesh/shared';

const VIRTUAL_INTERFACE_PATTERN =
  /^(utun|tun|tap|ppp|ipsec|wg|zt|tailscale|docker|veth|br-|vmnet|vboxnet|awdl|llw|anpi|bridge|lo\d*)/i;

export interface NetworkSnapshot {
  port: number;
  hostname: string;
  addresses: NetworkAddress[];
  preferredUrl: string;
}

function isPrivateLan(address: string): boolean {
  if (address.startsWith('192.168.')) return true;
  if (address.startsWith('10.')) return true;
  const match = /^172\.(\d+)\./.exec(address);
  if (match) {
    const second = Number(match[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

function priorityOf(address: string): number {
  if (address.startsWith('192.168.')) return 0;
  if (address.startsWith('10.')) return 1;
  if (isPrivateLan(address)) return 2;
  return 3;
}

function ipv4ToNumber(address: string): number {
  const parts = address.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) return 0;
  return ((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0;
}

/**
 * Enumerate shareable LAN IPv4 addresses, filtering loopback, link-local,
 * and common virtual/TUN/VPN/Docker interfaces. 192.168.x.x and 10.x.x.x are
 * ranked first so phones on the same Wi-Fi get a reachable URL.
 */
export function listLanAddresses(): NetworkAddress[] {
  const interfaces = os.networkInterfaces();
  const found: Array<NetworkAddress & { priority: number; numeric: number }> = [];
  const seen = new Set<string>();

  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    if (VIRTUAL_INTERFACE_PATTERN.test(name)) continue;
    for (const entry of entries) {
      // Node >= 18 exposes family as string; tolerate numeric families too.
      const family = String(entry.family);
      if (family !== 'IPv4' && family !== '4') continue;
      if (entry.internal) continue;
      const address = entry.address;
      if (!address || seen.has(address)) continue;
      if (address.startsWith('127.') || address.startsWith('169.254.')) continue;
      if (address === '0.0.0.0') continue;
      // APIPA or broadcast-ish guard.
      seen.add(address);
      found.push({
        name,
        address,
        url: '', // filled per port
        priority: priorityOf(address),
        numeric: ipv4ToNumber(address),
      });
    }
  }

  found.sort((a, b) => a.priority - b.priority || a.numeric - b.numeric || a.name.localeCompare(b.name));
  return found.map(({ name, address }) => ({ name, address, url: '' }));
}

export function buildUrl(address: string, port: number): string {
  return `http://${address}:${port}`;
}

export function getNetworkSnapshot(port: number): NetworkSnapshot {
  const hostname = os.hostname();
  const addresses = listLanAddresses().map((item) => ({
    ...item,
    url: buildUrl(item.address, port),
  }));
  const preferredUrl = addresses[0]?.url ?? `http://localhost:${port}`;
  return { port, hostname, addresses, preferredUrl };
}

const qrCache = new Map<string, string>();

/** Offline QR generation (no external image APIs) as an SVG data URL. */
export async function buildQrDataUrl(url: string): Promise<string> {
  const cached = qrCache.get(url);
  if (cached) return cached;
  const svg = await QRCode.toString(url, {
    type: 'svg',
    margin: 1,
    width: 360,
    errorCorrectionLevel: 'M',
    color: { dark: '#0B1220', light: '#FFFFFF' },
  });
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  qrCache.set(url, dataUrl);
  return dataUrl;
}

export async function buildNetworkInfo(
  port: number,
  options: { roomPinEnabled: boolean; connectedClients: number },
): Promise<NetworkInfo> {
  const snapshot = getNetworkSnapshot(port);
  const qrSvgDataUrl = await buildQrDataUrl(snapshot.preferredUrl);
  return {
    ...snapshot,
    qrSvgDataUrl,
    roomPinEnabled: options.roomPinEnabled,
    connectedClients: options.connectedClients,
  };
}
