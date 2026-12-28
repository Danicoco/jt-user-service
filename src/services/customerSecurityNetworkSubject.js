'use strict';

const { isIP } = require('node:net');

// The DigitalOcean header is usable only after operators have verified that
// every ingress overwrites client input and that no alternate path bypasses
// that ingress. Do not use req.ip: Express currently trusts forwarded input.
function customerSecurityNetworkSubject(req, env = process.env) {
  const source = env.CUSTOMER_SECURITY_NETWORK_SOURCE || 'socket';
  if (source === 'socket') return req?.socket?.remoteAddress;
  if (source !== 'digitalocean' || env.CUSTOMER_SECURITY_PROXY_TRUST_VERIFIED !== 'true') return null;

  const headers = req?.rawHeaders;
  if (Array.isArray(headers)) {
    let count = 0;
    for (let i = 0; i < headers.length; i += 2) {
      if (typeof headers[i] === 'string' && headers[i].toLowerCase() === 'do-connecting-ip') count++;
    }
    if (count !== 1) return null;
  }
  const value = req?.headers?.['do-connecting-ip'];
  if (typeof value !== 'string' || value !== value.trim() || !isIP(value)) return null;
  if (isIP(value) === 4) return value;

  // Canonicalize IPv6 spelling so equivalent forms do not create extra buckets.
  try {
    const canonical = new URL(`http://[${value}]/`).hostname.slice(1, -1);
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
    if (!mapped) return canonical;
    const hi = parseInt(mapped[1], 16), lo = parseInt(mapped[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  catch (_) { return null; }
}

module.exports = { customerSecurityNetworkSubject };
