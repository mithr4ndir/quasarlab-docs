# 2026-12-16 Live migration between the Intel and AMD hosts looked fine, then the guests kernel-panicked

The migration task said OK and pings never dropped. One to three minutes later
the guest was dead. An earlier report on this site said live migration between
the two Proxmox hosts was proven. That was wrong, and this page explains why.

## Symptom

The lab has two Proxmox hosts. pve is an Intel Xeon E5 v3 and pve2 is an AMD
Ryzen 9 5950X. Earlier that day every VM moved from `cpu: host` to
`cpu: x86-64-v3`, a CPU model both vendors can provide, so that guests could
live-migrate between the hosts during the PVE 9 upgrade windows.

In the pve2 window, guests were live-migrated from pve2 (AMD) to pve (Intel).
Every migration task finished cleanly, with about 50 ms of pause. Then, within
1 to 3 minutes:

- Five guests hung or kernel-panicked on pve: the management VM, authentik,
  wazuh, jellyfin and a Kubernetes node.
- The panic was `RIP kvm_kick_cpu+0x61`, "Fatal exception in interrupt".
- pve also logged a TSC frequency mismatch between the guest and the host,
  with no TSC scaling available.

The Kubernetes node took an etcd member with it, so etcd ran on 2 of 3 members
until the node came back.

## First hypothesis, and what made me revise it

**"x86-64-v3 makes cross-vendor live migration safe."** That was the premise
of the whole CPU type change. It came from a test earlier the same day:
authentik went from pve2 to pve and back with `qm migrate --online`, pinging
the whole time.

| Direction | Duration | Pause | Pings lost |
|---|---|---|---|
| pve2 to pve | 15 s | 84 ms | 0 |
| pve to pve2 | 17 s | 73 ms | 0 |

The health endpoint answered afterwards, and the report recorded "Proven both
ways". But the test watched the guest for seconds, and the failure takes
minutes. The round trip survived by luck. A green migration task and a ping
test only show that the move started; they do not show that the guest lived.

**"It is the TSC mismatch."** The mismatch was real and logged, but the stack
trace pointed somewhere more specific: a paravirtual hypercall.

## Real root cause

- At boot, a Linux guest on KVM patches its hypercall sites to the native
  instruction of the CPU it booted on: `VMMCALL` on AMD, `VMCALL` on Intel.
- After a live move to the other vendor, that instruction is the wrong one.
  KVM tries to fix it up by rewriting the instruction in guest memory. The
  guest's kernel text is read-only, so the rewrite faults.
- The hypercall in use is the paravirtual spinlock kick, `kvm_kick_cpu`, which
  PVE enables by default (`+kvm_pv_unhalt`). It fires as soon as one vCPU has to
  wake another, which on a busy guest is within minutes.
- It fails in both directions, Intel to AMD and AMD to Intel.

The CPU model does not change any of this. `x86-64-v3` hides vendor-specific
instruction set extensions, but the guest still learns the vendor at boot and
patches for it.

## Blast radius

- Five guests down until reset. `qm reboot` and `qm shutdown` timed out,
  because the guest agent was dead with the kernel. `qm reset` brought each one
  back.
- The management VM runs the agent sessions that were driving the window, so
  one of those sessions died with it.
- jellyfin and the Kubernetes node were reset a few minutes after the first
  three.
- No data was lost: every disk is on shared iSCSI storage, and a reset is a
  hard reboot, not a disk change.

## Fix

- **Moves between pve and pve2 are offline only:** shut the guest down,
  `qm migrate` (shared disks, so only the config moves, in 1 to 2 seconds),
  start it on the other host. The downtime is about 1.5 minutes per guest.
- **HA guests** move with an HA relocate, which stops and starts the guest.
  HA node maintenance mode is never used, because it live-migrates.
- **"Live migrate and reboot straight away" is not acceptable either**: the
  panic can come before the reboot.
- The maintenance window automation has no cross-vendor live path any more,
  and a test guards that setting.
- The rest of both windows used offline moves only. Both hosts finished the
  upgrade to PVE 9.3.1 the same evening.

What I did **not** change: the CPU type stays `x86-64-v3`. It costs nothing,
keeps every guest's instruction set the same on both hosts, and makes an
offline move a plain cold boot on the other side.

## Follow-ups

- The upgrade session report on this site was corrected (see the correction
  note at the top of [the report](../reports/2026-12-16-upgrade-session.md)).
- The Jellyfin incident from the same day said the VM moved to `x86-64-v3` so
  it can live-migrate. That page now points here.
- A live migration test has to watch the guest for minutes, under load, not
  for the length of a ping run.
