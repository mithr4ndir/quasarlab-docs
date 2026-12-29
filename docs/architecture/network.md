# Network

## CIDRs

| Range | What |
|-------|------|
| `192.168.1.0/24` | LAN, all physical and virtual hosts |
| `192.168.1.225-240` | MetalLB L2 LoadBalancer pool |
| `10.244.0.0/16` | Kubernetes pod CIDR (Calico) |
| `10.96.0.0/12` | Kubernetes service CIDR |

## The router

Since 2026-12-28 the router is **OPNsense**. It replaced pfSense. An Ansible role (`roles/opnsense` in [ansible-quasarlab](https://github.com/mithr4ndir/ansible-quasarlab)) manages its settings through the REST API. A person starts every run. No timer does, because a bad push can cut the lab off.

Since 2026-12-29 it is a pair of two small boxes:

- They share one gateway address by **CARP**. Clients keep the same gateway whichever box is in charge.
- **Connection state is synced**, so open connections survive a takeover.
- Internet and DHCP run only on the router in charge.
- Settings are copied from the first box to the second every hour. Prometheus alerts when the copy is stale or the two differ.

Measured by pulling the plug on the router in charge:

| Test | Result |
|------|--------|
| Second router takes over | 18 s |
| First router takes back | 14 s |
| A connection that was already open | Survived |

## How a request reaches an app

```mermaid
sequenceDiagram
  participant U as User
  participant CF as Cloudflare
  participant NPM as NPM
  participant LB as MetalLB IP
  participant SP as Speaker on owning node
  participant SVC as ClusterIP Service
  participant POD as Pod
  U->>CF: https://app.herro.me
  CF->>NPM: TLS, host header
  NPM->>LB: HTTP to LB IP
  Note over LB,SP: ARP request resolved by elected speaker
  SP->>SVC: kube-proxy DNAT
  SVC->>POD: traffic to ready endpoint
```

A few things worth noting:

- **MetalLB L2 elects one speaker per service IP.** That speaker answers ARP for the IP. If the elected speaker has no ready endpoint for the service, MetalLB withdraws the announcement (`reason: notOwner` in the speaker logs). This is a feature, not a bug, and it surfaced in the [pg_hba incident](../incidents/2026-05-03-grafana-metallb-pg_hba.md).
- **Pod-to-external SNAT.** Calico masquerades pod traffic that egresses the cluster, so external services like the Postgres VM see the **node IP** as the source, not the pod IP. This is the reason `pg_hba.conf` rules need to allow node IPs, not the pod CIDR alone.
- **NPM at the edge.** Most public hostnames terminate TLS at NPM and forward to a MetalLB IP behind it. Cloudflare proxies a subset of names for DDoS / privacy.

## DNS

`herro.me` is the public zone. Hostnames split into three buckets:

**Internet-reachable** (Cloudflare, valid Let's Encrypt cert, anyone on the public internet can hit them):

| Hostname | Backed by |
|----------|-----------|
| `docs.herro.me` | This site, served by GitHub Pages |

**Internal-only, by name** (the LAN DNS resolver points these at NPM, which forwards to the service):

| Hostname | Backed by |
|----------|-----------|
| `graphy.herro.me` | Grafana, MetalLB `192.168.1.229` |
| `argocd.herro.me` | ArgoCD UI, MetalLB `192.168.1.225` |

Grafana, ArgoCD and the Wazuh dashboard sign in through authentik with a second factor.

**Internal-only, by address** (no hostname, reached on the MetalLB IP):

| Service | Address |
|---------|---------|
| Homepage dashboard | `192.168.1.228` |
| Prometheus UI | `192.168.1.230` |
| Loki | `192.168.1.231` |
| Alertmanager | `192.168.1.233` |

The decision to keep the operational UIs internal is intentional: every public surface is an attack surface, and these tools are not designed primarily as public-facing apps. Anything that legitimately needs an external view (a status page, a public read-only Grafana dashboard) gets its own carefully scoped exposure rather than punching through the whole stack.

## MetalLB configuration

`IPAddressPool` covering `192.168.1.225-240`, paired with a single `L2Advertisement` that selects the whole pool. No node selectors, all three speakers are eligible to win an election for any IP.

Quick checks:

```bash
kubectl get ipaddresspool,l2advertisement -n metallb-system
kubectl get svc -A --field-selector spec.type=LoadBalancer -o wide

# What is each speaker actually doing right now?
for p in $(kubectl -n metallb-system get pod -l app.kubernetes.io/component=speaker -o name); do
  echo "=== $p ==="
  kubectl -n metallb-system logs --tail=200 $p \
    | grep -E "serviceAnnounced|serviceWithdrawn|notOwner"
done
```

## Firewall logs in Loki

Both routers send syslog to the Vector aggregator, which ships it to Loki. Ansible sets this up in `roles/opnsense/tasks/syslog.yml`.

- Transport is **TCP** to the aggregator's LoadBalancer address, port `5514`. pfSense could only send UDP, so the aggregator still has a second LoadBalancer Service for UDP on the same address, shared through `metallb.io/allow-shared-ip` (k8s-argocd#249).
- Format is **RFC 5424**. RFC 3164 stamps carry no timezone, so entries from a sender on local time would land in Loki hours off. With RFC 5424 the offset travels with each line and the Loki timestamp matches wall clock.
- The Loki label is `host="core.home.arpa"` for the first router, and each router has its own. RFC 5424 carries the FQDN, where every other host appears by short name. The name was kept from pfSense on purpose, so alerts, dashboards and old logs still line up.
- Loki raises `LogSourceSilent` when the router's logs stop arriving.

```logql
{host=~"core.*"} | json | appname != "filterlog"
```

is the useful starting query: everything the routers log except the packet-filter noise.

## Egress to the Postgres VM

This is the failure mode that bit me on 2026-05-03. The flow:

1. Pod on `k8cluster1` (10.244.216.x) opens a TCP connection to `192.168.1.123:5432`.
2. Calico's `cali-nat-outgoing` rule SNATs the source to the node IP `192.168.1.90`.
3. Postgres sees the source as `192.168.1.90` and consults `pg_hba.conf`.

If `pg_hba.conf` only allows the **pod CIDR** (`10.244.0.0/16`), traffic from the cluster will be rejected because by the time it reaches Postgres the source has already been rewritten. The fix is to allow the **node IPs** (`.89`, `.90`, `.91`) explicitly, or the LAN, or to disable masquerading for that destination in Calico (`natOutgoing: false` on a matching IPPool, which is heavier).

See the [pg_hba runbook](../runbooks/pg-hba-rejecting-k8s-pods.md).
