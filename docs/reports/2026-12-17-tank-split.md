# 2026-12-17 Tank split: VM disks and Kubernetes storage move to an NVMe mirror

One planned maintenance window. The VM disks and the Kubernetes NFS share left
the main NAS pool, `tank`, for a new pool, `flash`, built from the two NVMe
drives. Times are UTC.

## Summary

| Item | Outcome | PRs |
|---|---|---|
| New pool `flash`, two NVMe drives mirrored | Live, resilvered with 0 errors | ansible-quasarlab#378, #383 |
| VM disks, every guest | On `flash` over a new iSCSI target, all moves online | terraform-quasarlab#58 |
| Kubernetes NFS share, 17 volumes | On `flash` | k8s-argocd#334, #336 to #341 |
| `tank` log device | Removed, its drive became the second half of the mirror | ansible-quasarlab#378 |
| Nightly replication `flash` to `tank` | Running, all 45 VM volumes on the replica | ansible-quasarlab#383 |
| Guest disk latency | Write 1.92 to 0.84 ms, read 1.25 to 0.36 ms | k8s-argocd#344 |
| Old copies on `tank` | VM copies deleted. The old Kubernetes dataset waits for a node reboot | ansible-quasarlab#387 |

## Why

Every VM disk and every Kubernetes volume lived on `tank`, together with the
media library. `tank` is SATA SSD mirrors, not spinning disks. One drive model
in it has a known write latency tail and a bad batch history (see the
[2026-12-16 report](2026-12-16-upgrade-session.md#one-mirror-with-a-write-latency-tail)).
Small synchronous writes from VMs and databases shared that pool with bulk
media.

Meanwhile the two fastest devices in the NAS did almost nothing. One 4 TB NVMe
drive was `tank`'s log device and held about 108 MB. The other sat unused.

The plan follows [ADR 0009](../decisions/0009-nvme-repurposing.md): put the
latency-sensitive data on the NVMe drives, and leave bulk data on SATA.

## Design

| Pool | Drives | Holds |
|---|---|---|
| `flash` | Two 4 TB NVMe, one mirror | VM disks (`flash/proxmox_plugin`, new iSCSI target and Proxmox storage `truenas-flash`), the Kubernetes NFS share (`flash/k8s`), an ISO dataset |
| `tank` | SATA SSD mirrors | Media, and `tank/replica`, the nightly replica of the VM disks on `flash` |

- `flash` starts as a single disk on the unused NVMe drive. The log NVMe
  stays on `tank` until the VMs and Kubernetes have left, so no VM ever runs on
  `tank` without its log device.
- Every move keeps its old copy on `tank` until the mirror has resilvered and
  the first replication has finished. There are two copies throughout.
- The orchestration VM's disk goes to node-local NVMe, not to `flash`, so the
  machine running the window does not depend on the NAS.
- The Kubernetes etcd disks are node-local and stay where they are. Only the
  node OS disks move.
- Every change merged earlier behind a feature flag. The window started with
  one small PR that turned it on.

## The window

GO at 02:58, done at 05:42, about 2 h 45 min. Two moves ran at a time, one per
Proxmox node, each capped at 300 MiB/s. That is half the 10G storage link.

| Time | Step | Result |
|---|---|---|
| 02:58 | Flag PR merged, GO | ansible-quasarlab#378 |
| 02:59 | `flash` pool and objects created: datasets, iSCSI target, snapshot tasks, replication, NFS exports | Single disk, autotrim on, lz4 |
| 02:59 to 03:01 | Kubernetes share seeded from `tank`'s latest snapshot | 49 GB in 92 s |
| 03:02 to 04:02 | Kubernetes volumes moved per app: writer stopped, final rsync, PV recreated on `flash`, writer started | 17 volumes, each with a dry run diff of 0, equal sizes, SQLite integrity checks on 8 databases |
| 03:45 | Proxmox storage `truenas-flash` added on both nodes | Check mode failed on a bug, the real run was clean (see gotchas) |
| 03:45 to 03:51 | Canary: full clone of a template to `flash`, boot, 2 minutes of write and read | Pass |
| 03:52 to 04:49 | VM batches 1 to 5: services, databases, proxies, templates | All online moves. A 54 GB disk took about 3 minutes, a 100 GB disk about 6 |
| 04:50 to 05:25 | Kubernetes nodes, one at a time, each only after the previous one passed its checks | 527 s, 736 s and 538 s online moves. Every node stayed Ready, etcd 3 of 3 |
| 05:25 to 05:32 | `tank` log device removed | Gate: at most 12 sync commits in 120 s on the old datasets |
| 05:32 to 05:36 | Freed NVMe attached to `flash` as a mirror | 323 GB resilvered in 3 min 39 s, 0 errors |
| 05:40 to 05:42 | First replication `flash` to `tank/replica` | Finished, 0 warnings. Gap found for templates (see gotchas) |
| 06:06 to 06:19 | Template gap fixed and replication rerun | 45 of 45 VM volumes on the replica |
| 06:25 to 06:30 | 25 old VM disk copies on `tank` deleted | 423 GB freed |

## Results

Measured on the new before-and-after dashboard at equal load, 24 hours before
the window against after it.

| Metric | Before (`tank`) | After (`flash`) |
|---|---|---|
| Guest OS disk write latency | 1.92 ms | 0.84 ms |
| Guest OS disk read latency | 1.25 ms | 0.36 ms |
| NAS zvol read latency | 3.1 ms | 0.11 ms |

- No guest was stopped for a move. Guests that were stopped before stayed
  stopped, and guests that were running stayed running.
- No Kubernetes node went NotReady, and etcd kept 3 of 3 members.
- Prometheus queries for data three days old returned the same values as
  before the move.

## Gotchas

### Storage check mode failed on a fact that cannot exist yet

The Proxmox storage play's `--check` run failed when it added `truenas-flash`.
The check asserted a live fact about the storage entry, and on a first run that
entry does not exist yet. The real run was clean. Tracked in
ansible-quasarlab#381.

**Lesson:** a check mode run that asserts on live state needs a path for
"not created yet", or it blocks every first deployment.

### Orphaned NFSv4 delegations blocked the `tank/k8s` destroy

After every app had moved, deleting the old `tank/k8s` dataset failed with
`EBUSY`: it could not be unmounted. No process and no export held it. The NFS
server still held five NFSv4 write delegations on it for one Kubernetes node,
from before the moves: Loki index files and a SQLite WAL file.

That node had already unmounted the old share, so it would never return them.
The server keeps them until the client's lease state goes away.

Options were to wait for that node's next reboot, to expire the client's NFS
state by hand, or to force a recall from the NAS. A forced recall uses the
NFSv4 callback path that once wedged this NAS for eleven hours (see the
[NFSv4 callback deadlock](../incidents/2026-09-19-nfsv4-callback-deadlock.md)).
The choice was to wait. The dataset is unexported, has no snapshot task, and
goes at the next node reboot, at the latest in the Kubernetes maintenance window
on 2026-12-23. Tracked in ansible-quasarlab#387.

**Lesson:** moving NFSv4 clients to a new export does not release the old
export. Check the server's delegation state for the old superblock before you
plan to destroy it.

### Template disks never replicated

The first replication finished green and left out the four template disks.
Templates never change, so their only snapshot was Proxmox's own base
snapshot. The VM snapshot task had `allow_empty` off, so it never took a
snapshot of an unchanged volume, and replication only sends snapshots.

The fix turns `allow_empty` on for that task, in code (ansible-quasarlab#383).
After a manual snapshot and a rerun, all 45 VM volumes were on the replica.

**Lesson:** a green replication run says the snapshots it found were sent. It
does not say every volume has one. Count volumes on both sides.

### The Loki chart ignored its replica count

To stop Loki for its volume move, the plan set its replicas to 0. Chart version
22.0.1 renders one single-binary replica, whatever `replicas` says, when storage
is the filesystem. Loki was held instead with a node selector that no node
matches, which left the pod Pending and the writer stopped. The runbook records
the deviation (ansible-quasarlab#382).

**Lesson:** after you scale a Helm workload to 0, check the pods, not the
values.

## Status and follow-ups

- `tank/k8s` destroy: waits for the Kubernetes node reboot (ansible-quasarlab#387).
- Storage check mode bug: ansible-quasarlab#381.
- Monitoring gaps found while building the dashboards: an iSCSI boot login
  alert had no series to read, and the new VM dataset was missing from the
  dataset metrics (ansible-quasarlab#386).
- `tank` shrinks next: removal of the two mirrors with the problem drive model,
  each step with its own approval.
