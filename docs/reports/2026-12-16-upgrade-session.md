# 2026-12-16 Upgrade session: CPU type, live migration, Kubernetes 1.37, storage and a Jellyfin stall

!!! warning "Correction, 2026-12-16 evening"
    An earlier version of this report said live migration between the Intel
    host (pve) and the AMD host (pve2) was proven. **That was wrong.** Later the
    same day, guests that moved live between the hosts kernel-panicked within 1
    to 3 minutes, in both directions. Moves between the two hosts are now
    offline only. The details are in
    [the cross-vendor live migration incident](../incidents/2026-12-16-cross-vendor-live-migration-panic.md).
    The affected sections below are marked, and the PVE 9 outcome, the MetalLB
    failover gap and the pve_exporter fix were added.

One long session, run partly by voice. It covered the Phase 5 upgrade program
and a handful of side findings. Each item below stands on its own. Times are UTC
unless a section says otherwise.

## Summary

| Area | Item | Outcome | PRs |
|---|---|---|---|
| Observability | TrueNAS storage dashboard rendered empty | Fixed | k8s-argocd#323 |
| Observability | 13 dashboards defaulted to a datasource that no longer exists | Fixed | k8s-argocd#326 |
| Observability | No view of per-VM configuration | Collector and dashboard live | ansible-quasarlab#365, k8s-argocd#325 |
| Observability | Leftovers from the storage plugin swap | Cleaned up | ansible-quasarlab#352, k8s-argocd#321, k8s-argocd#322 |
| Storage | One NAS mirror with a write latency tail | Root caused to the drive model | issue ansible-quasarlab#193 |
| Storage | Capacity map and a two-pool design | Planned, merged behind a flag; executed 2026-12-17 ([tank split](2026-12-17-tank-split.md)) | ansible-quasarlab#361, #362, #363; terraform-quasarlab#58 |
| Proxmox | CPU type `host` to `x86-64-v3` on every VM | Applied and rebooted, one node left | terraform-quasarlab#59, ansible-quasarlab#364 |
| Proxmox | Live migration between Intel and AMD | **Not safe**: guests panic 1 to 3 minutes after the move. Offline moves only | ansible-quasarlab#369 |
| Proxmox | A Terraform apply rebooted two staging VMs | Incident, fix pending | follow-up PR |
| Proxmox | PVE 9 prerequisites | Merged | ansible-quasarlab#354, #355, #356 |
| Proxmox | PVE 9 on both hosts | Done, both on 9.3.1 | ansible-quasarlab#356, #369, #370, #371, #373 |
| Proxmox | pve_exporter failed after the upgrade (Python 3.13) | Fixed | ansible-quasarlab#371 |
| Kubernetes | MetalLB IPs did not fail over from a powered-off node | Mitigated by hand, durable fix in progress | follow-up PR |
| Kubernetes | 1.36.8 to 1.37.4 | Two of three nodes done | ansible-quasarlab#358, k8s-argocd#324 |
| Networking | Router migration parity | Merged | ansible-quasarlab#359, #360 |
| Networking | Jellyfin playback pauses | Root caused to single-stream WAN throughput | ansible-quasarlab#366 |
| Process | Three firing playbook failure alerts | Open | ansible-quasarlab#330 covers one |
| Workstation | Voice dictation and headset setup | Configured | none |

For scale: 196 pull requests were merged across the lab repos from 2026-12-01
to 2026-12-16, 18 of them on the 16th. November had 20.

| Repository | Merged since 2026-12-01 |
|---|---|
| ansible-quasarlab | 112 |
| k8s-argocd | 54 |
| terraform-quasarlab | 20 |
| claude-config | 6 |
| truenas-config-backup | 3 |
| resume | 1 |

---

## Observability and Grafana

### TrueNAS storage dashboard rendered empty

**What we found.** The TrueNAS storage and drive health dashboard showed no data
in any panel. Its datasource variable had an empty `current` value. It was the
only dashboard with no default at all, so its panels had nothing to resolve
against.

**Why it mattered.** It is the dashboard for drive health, and the storage
investigation below needed it.

**What we did.** k8s-argocd#323 set the default to the real Prometheus
datasource.

**Verification.** Argo rolled the ConfigMap, and the Grafana API served the new
JSON.

**Status.** Done.

### Thirteen dashboards pointed at a datasource that no longer exists

**What we found.** 13 dashboards defaulted their datasource variable to
`Prometheus-K8s`, a name that no longer exists. They only rendered because
Grafana falls back to the default datasource.

**Why it mattered.** It is the same bug class as the empty dashboard. Any change
to the default datasource would have blanked all 13.

**What we did.** k8s-argocd#326 pointed them all at the real datasource: 18
lines in 13 files, with no query or panel changed.

**Verification.** Every dashboard JSON parses, the repo CI passed, and no file
mentions the old name any more.

**Status.** Done.

### A per-VM configuration collector and dashboard

**What we found.** Nothing showed how each VM is configured. The Proxmox
exporter has no CPU type, machine type, BIOS, guest agent flag, bridge, VLAN or
pending changes.

We also hit a trap. `qm config <id>` without `--current` merges pending changes
into its output. It reported a Kubernetes node as already on the new CPU type
while the VM was still running the old one.

**Why it mattered.** The CPU type rollout below needed to see, per VM, what is
actually running and what is only pending.

**What we did.**

- ansible-quasarlab#365 adds a small collector on both Proxmox hosts.
  - It runs every 5 minutes.
  - It reads the guest config files directly: the top section is the running
    config, and the `[PENDING]` section is what `qm pending` lists.
  - It exports an allowlist of keys only. SSH keys, cloud-init passwords,
    descriptions, IP config and SMBIOS never reach Prometheus, and a test
    asserts that.
- k8s-argocd#325 adds the dashboard Platform / Proxmox guest configuration.
  It also adds an Alertmanager alert for when the collector stops writing.
- Both merged, the collector first. Rather than wait for the hourly run, the
  monitoring playbook ran once against the two Proxmox hosts only.

**Verification.** The run finished with no failures on either host, and the
first scrape matched what we expected.

| Host | CPU type | VMs, first scrape |
|---|---|---|
| pve | x86-64-v3 | 12 |
| pve | host | 5 |
| pve | x86-64-v2-AES | 1 |
| pve2 | x86-64-v3 | 8 |
| pve2 | host | 1 |

**Status.** Done.

### Leftovers from the storage plugin swap

**What we found.** Metrics, an alert and panels for the retired iSCSI storage
were still there. So was an OpenSearch datasource for Wazuh that cannot work,
because the indexer listens on localhost by design.

**What we did.**

- ansible-quasarlab#352 dropped the old metrics.
- k8s-argocd#321 retired the alert and the panels.
- k8s-argocd#322 removed the datasource.

**Status.** Done.

---

## Storage and the NAS

### One mirror with a write latency tail

**What we found.** The ZFS vdev latency alert fired on one mirror of the main
pool. That mirror is two Inland 4TB SATA SSDs from one production batch.

| Measure | Value |
|---|---|
| Mirror write p99 since 2026-12-14 | 0.66 to 0.84 s |
| The same, before | 0.04 to 0.30 s |
| Sibling mirrors | about 10 ms |
| Device mean await | 1 to 4 ms, normal |
| Writes slower than 67 ms, the two drives | 0.54% and 0.69% |
| The same, every other drive | 0.02 to 0.10% |
| SATA link resets, the two drives | 332 each |
| The same, the other drives | 6 |

- SMART is clean: wear 1%, no CRC errors.
- Ruled out: cable, slot, allocator, TRIM and scrub.
- The vendor has no firmware update.
- The drive is a white-label QLC model with a Realtek controller.

**Why it mattered.** Three other drives of the same model had already died in
this NAS. VM disks and the Kubernetes NFS share lived on the pool (they moved
off it on 2026-12-17, see the [tank split](2026-12-17-tank-split.md)).

**What we did.**

- Decided to replace all five drives of that model, and never to mirror two of
  them together again.
- Kept the alert, since it is telling the truth, with no silence.
- Added the findings to the RMA issue, ansible-quasarlab#193.

**Status.** The drives come out on an on-site visit, described below.

### Capacity map and a two-pool design

**What we found.**

| Item | Size |
|---|---|
| Main pool, total | 14.7T |
| Main pool, allocated | 5.06T |
| Media | 4.66T, 92% of the data |
| VM disks | about 300G used of 1.7T provisioned |
| Kubernetes share | 51G: 14G live, 37G snapshots |

One 4TB NVMe drive is the pool's log device and uses only 108M of it. A second
4TB NVMe drive sits unused.

**Why it mattered.** Small synchronous writes from VMs and Kubernetes share a
pool with bulk media and slow QLC drives. The two NVMe drives can carry the
latency-sensitive data on their own.

**What we did.** Planned only. Everything is merge-inert behind a feature flag.

- A new pool, `flash`, starts on the unused NVMe drive alone. It gets VM disks,
  ISOs and the Kubernetes share, a new iSCSI target and a new Proxmox storage.
- It replicates nightly back to the main pool.
- The log NVMe joins as a mirror only after VMs and Kubernetes have left the
  main pool.
- The main pool then shrinks with `zpool remove` of two mirrors, to about 7.2T
  at about 66% full.
- PRs:
  - ansible-quasarlab#361, multi-storage support in the Proxmox role;
  - ansible-quasarlab#362, the runbook;
  - ansible-quasarlab#363, the NAS side.
- Two bugs surfaced in review of #363:
  - Lint flagged 19 role variables without the role prefix.
  - The gate for removing the log device checked whether the old datasets
    existed. Leftover copies always exist, so the gate could never open. It now
    measures sync write activity instead.

**Verification.** #363 has 31 tests, the full suite passed 2179, and CI is green.

**Status.** Done on 2026-12-17: see the [tank split](2026-12-17-tank-split.md).
terraform-quasarlab#58 merged in that window.

### On-site drive swap plan

**What we found.** Four of the five drives can be pulled once their mirrors are
removed from the pool. The fifth shares a mirror with a healthy drive, so it
needs a replacement first.

**What we did.** Wrote the on-site steps into the runbook:

1. Do the remote prerequisites first: data moved, log device removed, two
   mirrors removed.
2. Pull four bays.
3. For the fifth, buy one 4TB TLC SATA SSD before the trip. Run a
   `pool.replace`, wait for the resilver of about 2.3T (1.5 to 2.5 hours), then
   pull.

**Status.** If the windows slip, the pulls wait for the next trip.

---

## Proxmox and VMs

### CPU type `host` to `x86-64-v3`

**What we found.**

- Every VM ran with `cpu: host`.
- One host is an Intel Xeon E5 v3 and the other an AMD Ryzen 9 5950X. With
  `host`, a VM cannot live-migrate between them.
- The maintenance planner refused to plan the second host at all, because the
  management VM could not move.

**Why it mattered.** Without live migration, every host window means shutting
guests down. `x86-64-v3` still gives the guests AVX2, FMA and BMI2.

**Correction.** The CPU type change does not make live migration between the
two vendors safe; see the correction at the top. It stays, because it costs
nothing and keeps the instruction set identical on both hosts.

**What we did.**

- terraform-quasarlab#59 changed the VM module default to `x86-64-v3` and was
  applied stack by stack. 14 VMs changed, and nothing was added or destroyed.
- ansible-quasarlab#364 covers the VMs Terraform does not manage, and the
  templates. Stopped VMs and templates needed nothing more. Five running VMs
  had the change pending.
- `qm reboot` applies a pending change. A reboot from inside the guest does not.
  Each VM was rebooted on its own, with Alertmanager silences:

| VM | Downtime |
|---|---|
| pbs2 | 34 s |
| pbs1 | 50 s |
| llm1 | 38 s |
| wazuh | 27 s |
| authentik | 23 s |
| jellyfin | 23 s |
| nginx1 | 24 s |
| nginx2 | 31 s |
| uptime-kuma | 46 s |
| musicbot | 36 s |
| timescaleDB | 38 s |
| postgresql | 38 s |
| npm | 41 s |
| command-center1 | about 30 s to SSH |

- None needed a forced stop.
- The Kubernetes API VIP stayed up through the nginx pair: one held it while the
  other rebooted.
- The Kubernetes nodes take their reboot inside the 1.37 drains, so each node is
  drained once.

**Verification.** Every guest shows the new type in `qm config --current`, with
nothing pending, and has a fresh uptime. Inside a Kubernetes node, the guest
flags list avx2, fma, bmi2 and movbe.

**Status.** One Kubernetes node is left, and it goes inside its drain. The
reboot procedure's health check for the nginx pair should test the haproxy port.
Neither VM serves 80 or 443.

### Incident: a Terraform apply rebooted two staging VMs

**What we found.** Applying the CPU change rebooted two OPNsense staging VMs.
Their stack does not set `automatic_reboot = false`, so it gets the provider
default, `true`. The shared VM module already sets `false`.

**Why it mattered.** On a production stack, the same apply would have rebooted
production VMs outside any window.

**What we did.** Both came back on the new type, and the incident went into the
ledger.

**Status.** A PR sets `automatic_reboot = false` on that stack.

### Live migration between Intel and AMD

!!! failure "Superseded the same day"
    The conclusion of this section was wrong. The test below watched the guest
    for seconds, and the failure takes minutes. Later that day, guests moved
    live between the hosts kernel-panicked within 1 to 3 minutes. See
    [Incident: cross-vendor live migration panics](#incident-cross-vendor-live-migration-panics)
    below. The original text is kept as it was written.

**What we found.** It was not known whether a live move between the two hosts
would work on the new CPU type.

**What we did.** Moved authentik from pve2 to pve and back with
`qm migrate --online`, pinging it the whole time.

| Direction | Duration | Transfer speed | Pause | Pings lost |
|---|---|---|---|---|
| pve2 to pve | 15 s | 514 MiB/s | 84 ms | 0 |
| pve to pve2 | 17 s | 411 MiB/s | 73 ms | 0 |

**Verification.** The health endpoint returned 200 afterwards, and the guest
shows a single boot. Note that `qm status` uptime is the age of the local QEMU
process, so it resets on every migration even though the guest did not restart.

**Status, as written at the time.** Done. Host windows can now move guests
instead of stopping them. **Wrong: see the incident below.**

### Rebooting the management VM without losing the agent sessions

**What we found.** command-center1 runs the terminal workspace manager and all
the long-running agent sessions. A careless reboot would cut every one of them.

**What we did.**

- Waited until no session was working.
- Saved the layout and the session list.
- Stopped every watcher pointed at the VM.
- Ran `qm reboot` from the hypervisor directly, not through the VM itself.

**Verification.**

- SSH was back in about 30 seconds, on the new CPU type.
- No systemd unit failed.
- The workspace manager restored all 15 workspaces by itself and resumed every
  agent session by its original id. No context was lost.

**Status.** Done.

### PVE 9 prerequisites

**What we did.**

- ansible-quasarlab#354 dropped the retired storage from the evacuation logic.
- ansible-quasarlab#355 retargeted the boot gate from the NAS REST API, which
  TrueNAS is removing, to its WebSocket API and the iSCSI port.
- ansible-quasarlab#356 is the runbook for the pve2 window.

**Verification.** The boot gate was checked live on both hosts.

**Status.** Merged.

### PVE 9 window for pve2: plan and decisions

**What we found.**

- The preflight is clean apart from known items:
  - a `systemd-boot` package to remove;
  - an NVIDIA driver to purge;
  - one API role check that stays failing by design until both hosts run 9.
- pve has 125G of memory with 85G free.

**What we did.** The upgrade order is pve2 first, and the window was approved.

- **Live-migrated to pve:** (superseded: this is the step that failed, see the
  incident below) the management VM with its local disk, jellyfin,
  wazuh, authentik, and one Kubernetes node after its drain.
- **Down for the window:** the second Kubernetes node on pve2, drained first,
  plus nginx2 and pbs2. nginx1 keeps the VIP, and etcd keeps two of three
  members throughout.
- **llm1 is shut down for the window.** It is configured for 48G but was using
  about 11G. A model load mid-window could have run pve out of memory. Without
  it, pve peaks around 78G.
- **Moving guests back** from PVE 8 to PVE 9 is supported live by Proxmox.
  Only 9 to 8 is not. (Moot here: between these two hosts every move is now
  offline.)
- **Silences** cover the host and every guest that moves or goes down, for
  three hours. Playbook failure alerts are excluded, so they still fire.
- **Ansible timers** are paused right before the first step.

**Status.** The window starts after the Kubernetes upgrade finishes. pve gets
its own window later. Both windows ran the same evening; see below.

### Incident: cross-vendor live migration panics

**What we found.** In the pve2 window, guests were live-migrated from pve2
(AMD) to pve (Intel), all on `x86-64-v3`. Every migration task finished
cleanly with about 50 ms of pause. Within 1 to 3 minutes, five guests hung or
kernel-panicked on pve: the management VM, authentik, wazuh, jellyfin and a
Kubernetes node. The panic was `RIP kvm_kick_cpu+0x61`.

**Why.** A Linux guest on KVM patches its hypercalls at boot to the native
instruction of its CPU vendor: `VMMCALL` on AMD, `VMCALL` on Intel. On the
other vendor KVM tries to rewrite that instruction, and the guest's kernel text
is read-only, so the rewrite faults. The hypercall in use is the paravirtual
spinlock kick, which PVE enables by default. It fails in both directions. The
earlier authentik round trip survived by luck.

**What we did.**

- Reset the five guests with `qm reset`. `qm reboot` and `qm shutdown` timed
  out, because the guest agent died with the kernel.
- Stopped every live migration. From then on, every move between the hosts was
  offline: shut down, `qm migrate`, start. The disks are shared, so each move
  takes 1 to 2 seconds and each guest is down about 1.5 minutes.
- HA guests move with an HA relocate, never with HA maintenance mode, which
  live-migrates.
- "Live migrate and reboot straight away" was rejected too: the panic can come
  first.
- ansible-quasarlab#369 removed the cross-vendor live path from the maintenance
  window automation, with a test guarding it, and rewrote the PVE 9 runbook.

**Status.** Rule in force: moves between pve and pve2 are offline only. Full
writeup:
[the cross-vendor live migration incident](../incidents/2026-12-16-cross-vendor-live-migration-panic.md).

### PVE 9 on both hosts

**What we did.**

- **pve2 first.** Guests left by offline moves, then a root LVM snapshot for
  rollback, Debian sources moved to trixie, and a full upgrade of about 1,130
  packages with no dpkg errors. pve2 rebooted onto PVE 9.3.1 with kernel 7.0,
  and pve stayed quorate throughout.
- The guests went back to pve2 offline, the Kubernetes nodes one at a time,
  each drained first and checked after: etcd 3 of 3, every gate passed.
- pve2 was accepted, and its rollback snapshot removed.
- **Then pve.** The same steps, with the guests moved offline in one batch to
  pve2, about 1.5 minutes down each. The Kubernetes node on pve stayed in place
  and went down for the window, so etcd ran on two of three members and no two
  nodes were ever down together.
- pve rebooted onto PVE 9.3.1, and the remaining guests started.

**Problems found and fixed in code.**

- open-iscsi tried to log in before the storage network answered, a boot race
  that trixie exposed. ansible-quasarlab#370 makes it wait for the NAS.
- pve_exporter failed on both hosts, below.
- An unused libvirt install was left half-upgraded on pve. ansible-quasarlab#373
  removes it.

**Verification.** Both hosts on PVE 9.3.1, quorum 3 of 3 with the QDevice, no
failed systemd units on either host, every guest back and its agent
answering, all three Kubernetes nodes Ready.

**Status.** Done.

### pve_exporter broke on Python 3.13

**What we found.** After each host's upgrade, the Proxmox exporter failed with
`ModuleNotFoundError`. It is installed with pipx into a virtual environment
built on the system Python. Debian 13 moved the system Python from 3.11 to
3.13, so the environment pointed at an interpreter that had none of its
packages. The role only installed when the binary was missing, so it never
noticed. The Proxmox metrics for that host stopped.

**What we did.** ansible-quasarlab#371 compares the system Python's minor
version with the version recorded in the environment's own `pyvenv.cfg`, and
reinstalls only when they differ. A healthy host stays unchanged. The
monitoring playbook then ran once per host.

**Verification.** 12 tests drive the role's real expressions, and all 12 fail
against the old role. After the runs, pve_exporter is active on both hosts and
Prometheus has about 1,100 `pve_` series per host again.

**Status.** Done.

---

## Kubernetes

### 1.36.8 to 1.37.4

**What we found.** The cluster was ready. etcd and Calico had been upgraded the
day before, and ansible-quasarlab#358 carries the version pin and the runbook.

**What we did.**

- One node at a time, each with a fresh off-node etcd snapshot first.
- Each node's CPU reboot is folded into its drain: kubeadm and kubelet, then
  `qm reboot` while still cordoned, then verify, then uncordon.
- Before the last node, k8s-argocd#324 scaled six SQLite apps on NFS to zero,
  because they must never be evicted mid-write. A PR scales them back after.

**Verification.** The first two nodes finished cleanly:

- v1.37.4, etcd 3.7.0, a cold boot onto the new CPU type;
- etcd 3 of 3, uncordoned;
- 0 failures in 30 VIP probes, every gate passed, every pod back.

**Status.** The last node and the scale-back PR were still to come at the time
of writing.

### MetalLB did not fail over from a powered-off node

**What we found.** In the pve2 window, one Kubernetes node was powered off.
Five LoadBalancer IPs stayed assigned to it and stopped answering ARP, so those
services were unreachable from the LAN.

MetalLB's speakers run without memberlist, its fast dead-node detection. Each
speaker then decides who owns an IP from the Node objects alone. A powered-off
node's Node object kept its network condition at "available", because nothing
clears that on a power-off, so every speaker still picked the dead node.
Restarting the speakers did not help, which pointed at the node condition and
not the pods.

**What we did.**

- Set the node's `NetworkUnavailable` condition to true by hand. Within 20
  seconds the five IPs moved to live nodes and answered again.
- For every later planned shutdown, the condition was set before the shutdown
  and cleared once the node was back.

**Status.** Mitigated. The durable fix is to enable memberlist in the MetalLB
values, so an IP fails over in seconds without anyone touching the node. Until
then, an unplanned node loss leaves its IPs dark.

### A false STOP from the gate script

**What we found.** The upgrade script stopped with "etcd not 3/3 after kubelet
restart". etcd was in fact healthy, 3 of 3.

The check piped the gate script into `grep` under `pipefail`. The gate script
exits 1 while a node is cordoned, so the check could never pass at that point.

**What we did.** Verified etcd, every API server's `/readyz`, the VIP and Argo
by hand, cleared the STOP and carried on.

**Status.** The check should read the etcd member count without relying on the
gate script's exit code while a node is cordoned.

---

## Networking and the edge

### Router migration parity

**What we did.** ansible-quasarlab#359 compared 78 objects between the current
router and the OPNsense configuration in code:

- 40 match;
- 21 are mapped;
- 12 are dropped, each with a reason;
- 5 are fixed.

One of the fixes: the role had never created port forwards, because of a
whitespace bug in a Jinja `{% set %}`. ansible-quasarlab#360 added a router
version reader that works with either router.

**Status.** One operator tool lives outside any repo. It must be ported or
retired before the cut-over.

### Jellyfin playback pauses

**What we found.** One evening a 4K film paused for one or two seconds at a
time. The player was a browser, streaming over the internet from the lab to
another city through the reverse proxy.

The file was HEVC 10-bit with Dolby Vision. It averages 16.8 Mbps, and its six
second chunks peak at about 59 Mbps. Jellyfin sent the video untouched and only
converted the 7.1 audio to stereo.

| Measure | Value |
|---|---|
| Per-chunk delivery to the client | minimum 25 Mbps, median 59 Mbps |
| Chunks that took longer to arrive than to play | 6 |
| Further chunks near that limit | about 30, in one 20 minute stretch |
| Jellyfin VM CPU while streaming | about 2.5% |
| Stream speed on the server | 9.6 to 33 times real time |
| Round trip, client to lab | 86 ms |
| One TCP stream, lab to client, three runs | 85, 91 and 121 Mbps |
| Lab uplink | 1 Gbps symmetric fiber |
| Client Wi-Fi link | Wi-Fi 5, 702 Mbps |

- There were no errors in the Jellyfin or proxy logs.
- An image-based (PGS) subtitle was picked once. It forced a software 4K
  burn-in transcode for about a minute, the only CPU spike of the evening.
- The proxy used the default congestion control, `cubic`.

**Why it mattered.** The pauses were the browser buffer running dry on chunks
that arrived slower than real time.

- Not the server CPU, the storage or NFS.
- Not raw bandwidth on either end.
- The limit was one long-distance TCP connection with default tuning.

**What we did.**

- ansible-quasarlab#366 turns on BBR with the `fq` qdisc on the reverse proxy
  VM through the baseline role, and records the decision.
- Recommended for remote viewing:
  - use Jellyfin Media Player or Infuse, which buffer far more than a browser;
  - prefer SRT subtitles over PGS;
  - keep 1080p versions at 8 to 10 Mbps of the 4K films watched away from home.

**Status.** Repeat the single-stream test after BBR is live. Keep the Jellyfin
VM on `x86-64-v3`: it already exposes AVX2. (The original text said `host`
would break live migration; live migration between the two hosts is not safe
on either CPU type, see the correction at the top.)

### A changed SSH host key

**What we found.** SSH from the laptop to the reverse proxy VM failed host key
verification. The VM's host keys date from an earlier rebuild, after the laptop
had saved the old key. A reboot does not change host keys.

**What we did.** Nothing. Nobody bypassed the check, and the investigation used
the proxy logs in Loki instead.

**Status.** The operator confirms the rebuild before replacing the saved key.
That is the point of the check.

---

## Process

### Three firing playbook failure alerts

**What we found.** Three alerts were firing, all from before the session:

- The standalone maintenance window. It failed on an empty `delegate_to` in a
  skipped task. ansible-quasarlab#330 fixes it, and the alert clears at the next
  run.
- The Kubernetes maintenance window, probably the same bug. Not confirmed.
- The Wazuh playbook. New, not yet investigated.

**What we did.** Kept them firing. Window silences never cover playbook
failures.

**Status.** Look at the last two after the pve2 window.

### Working patterns that held up

- Long reboots and migrations ran from the laptop straight to the hypervisors.
  A reboot of the management VM could not cut them.
- Every step got a line in a shared ledger, and every PR merged only on green
  CI.
- Background watchers polled the ledger. A timestamp filter needs the trailing
  `Z` and a date guard, or it trips on the header row.

---

## Workstation and voice

**What we found.** The session moved to the desktop app to work by voice.
Speech recognition garbled sentences, and the first word of each spoken reply
was clipped.

**What we did.**

- Installed the headset vendor's app.
- Turned off Windows audio enhancements on the headset microphone, which fixed
  recognition.
- Turned off on-head detection, but the clipping stayed. It comes from the
  wireless link waking up: quiet background audio reduces it, and a wired
  connection removes it.
- Kept the boom-arm mute, a headset-level mute that works in every app.

**Status.** Done.

---

## Open items

**Operator actions:**

- Buy one 4TB TLC SATA SSD before the on-site trip.
- Send the RMAs for the failed and failing SSDs.
- Add the token Renovate needs, then merge its three PRs.
- Port or retire the out-of-repo router tool before the cut-over.
- Rotate the NAS admin password.
- Give the home dashboard a read-only NAS API key.
- Confirm the proxy VM rebuild, then refresh the saved host key.

**Pending work:**

- Kubernetes 1.37.4 on the last node, then scale the SQLite apps back.
- The `automatic_reboot = false` fix for the staging stack.
- The pve2 and pve PVE 9 windows are done (both on 9.3.1). Next, the storage
  split, with terraform-quasarlab#58 inside it.
- Enable MetalLB memberlist, so a powered-off node's IPs fail over by
  themselves.
- The on-site drive pulls.
- The two uninvestigated playbook failure alerts.
- The nginx health check and the false-STOP gate check.
