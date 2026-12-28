# Customer security network limiting

Passkey and recovery limits use the socket peer by default; that preserves the existing behavior and may group customers behind a proxy. This change does not enable either feature.

An operator may opt in to the DigitalOcean client-IP header with `CUSTOMER_SECURITY_NETWORK_SOURCE=digitalocean` and `CUSTOMER_SECURITY_PROXY_TRUST_VERIFIED=true`, but only after independently verifying that the deployed ingress overwrites client-supplied `do-connecting-ip` on every route to this service, that no alternate origin can bypass that ingress, and that any upstream proxy provides the expected client address. Test both the custom domain and any platform hostname. Header syntax and duplicates are checked; missing or invalid inputs fail closed. `req.ip` and `X-Forwarded-For` are not used.

The flags are operator assertions, not proof of a trustworthy network. A proxy could still supply a spoofable or shared value. The separate passkey and recovery readiness gates remain in force. Confirm the ingress behavior with the platform provider, exercise deployed requests from multiple networks with synthetic inputs, and set up alerting for limits before setting any readiness gate.

Unset both flags or set the source to `socket` to restore the original behavior. This may reintroduce shared buckets; leave affected features disabled if that is unacceptable. Never log authentication tokens, secrets, codes, or full forwarding headers while testing.
