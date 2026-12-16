# 2026-12-16 Jellyfin paused for 1 to 2 seconds on remote 4K playback, and it was one TCP connection across the country

A movie night with short freezes. The server was idle, the storage was fine,
the lab has gigabit fiber and the client had a fast Wi-Fi link. The bottleneck
was the one thing nobody looks at: a single TCP connection running default
congestion control over 86 ms of round trip.

## Symptom

On the evening of 2026-12-15 (US Pacific), "Dune" (2021) played in Jellyfin
Web, in Chrome on a Mac, from across the country. The lab is in Miami. Every
so often the picture froze for one or two seconds and then carried on. Nothing
alerted.

## First hypothesis, and what made me revise it

**"It is a raw 4K file and the server cannot keep up."** The obvious
suspects were a transcode that falls behind real time, or the NAS. The NAS
has a known slow mirror of two consumer SSDs with bad write tails, so it was
a fair guess.

The Jellyfin logs said otherwise. The session was a **Direct Stream**: the
video passed through untouched, and only the E-AC-3 7.1 audio was converted to
stereo AAC. The stream's ffmpeg ran at **9.6x to 33x real time**, went idle 15
times because it was so far ahead, and the VM sat at about **2.5% CPU**. The
proxy logged a time-to-first-byte of about 0.01 s on steady-state chunks. Every
chunk was ready long before the browser asked for it.

Storage was out for the same reason. One NAS disk did show a 354 ms read
average at one point, but ffmpeg was minutes ahead of playback, so it never
reached the viewer.

**"Then it is the Wi-Fi, or the lab's uplink."** Also no. The lab has 1 Gbps
symmetric fiber, and the switch uplink averaged about 29 Mbps at the time. The
client's Wi-Fi 5 link was at 702 / 585 Mbps.

## Real root cause

The reverse proxy's access log has the size and download time of every chunk.
Chunks are about 6 seconds of video each.

| What | Value |
|---|---|
| File | HEVC Main 10, 3840x1604, Dolby Vision 8.1, average 16.8 Mbps |
| Median chunk | 13 MB, about 17 Mbps |
| Largest chunk | 44.5 MB, about 59 Mbps |
| Per-chunk delivery speed | minimum 25 Mbps, median 59 Mbps |
| Chunks that took longer to download than to play | 6, at 6.1 to 7.7 s |
| Chunks that took 4 to 6 s | about 30 more, all in the last 20 minutes |

So the trigger was the file's bitrate: in heavy scenes the encoder spends up to
59 Mbps. But the constraint was delivery. Then I measured a single TCP stream
from the lab to the client's network directly:

```text
round trip     86 ms average (80 to 97)
one stream     85, 91, 121 Mbps   (three runs of 200 MB)
```

A browser fetches each chunk over **one** connection. On an 86 ms path, CUBIC
(the Linux default) grows its window slowly and halves it after any lost
packet. One stream topped out near 100 Mbps, and lower on a busy evening. A
59 Mbps chunk at 25 to 60 Mbps of delivery arrives slower than real time. The
browser's media buffer is small, so it ran dry and playback paused.

The proxy was running `cubic` with `fq_codel`, and BBR was not even loaded.

## Blast radius

Only remote viewers of high-bitrate files in a browser. Local playback is
fine, because the round trip is under 1 ms. Dedicated players such as
Jellyfin Media Player or Infuse also hide it, because they keep a much larger
buffer.

One side finding: for about a minute an image-based (PGS) subtitle was picked.
Chrome cannot draw PGS, so Jellyfin burned it into the 4K video in software,
at about 1.8x real time with no GPU. That works, with little to spare. Text
(SRT) subtitles avoid it.

## Fix

The reverse proxy now uses **BBR with the `fq` queue discipline**
(ansible-quasarlab#366):

```yaml
# host_vars for the reverse proxy only
vm_baseline_sysctl_host:
  net.core.default_qdisc: fq
  net.ipv4.tcp_congestion_control: bbr
```

BBR estimates bottleneck bandwidth and round trip instead of treating every
lost packet as congestion. A single long-distance stream therefore holds a
much higher rate, and it recovers from a loss without halving. It only changes
how the proxy **sends**, which is exactly the direction that was starving.

The baseline Ansible role got a new per-host sysctl map, merged over the fleet
map, plus a step that loads `tcp_bbr` now and at every boot when a host
selects it.

**What I did not change, and why:**

- **The fleet.** Inside the lab every round trip is under a millisecond, and
  the Kubernetes nodes, NFS and iSCSI paths have nothing to gain. Only the
  host that sends big streams to distant clients opts in.
- **Jellyfin's internet streaming bitrate limit.** Jellyfin compares it to
  the file's average bitrate (17.6 Mbps), not its peaks. A cap low enough to
  matter forces a 4K software transcode with tone mapping, which this server
  does with little margin.
- **The CPU type of the Jellyfin VM.** The investigation suggested `host` to
  speed up software transcoding. The VM moved to `x86-64-v3` the same day,
  which already exposes AVX2, FMA and BMI2. That change was made to allow live
  migration between the Intel and AMD hosts, which turned out not to be safe:
  see [the cross-vendor live migration incident](2026-12-16-cross-vendor-live-migration-panic.md).
  Moves between the hosts are offline only.

## Follow-ups

- Verify on the next remote 4K playback: per-chunk download rates from the
  proxy access log, compared with the table above.
- For remote viewing, use a dedicated player instead of the browser.
- Keep a 1080p version of 4K films watched remotely (8 to 10 Mbps). Jellyfin
  groups it as a second version of the same film.
- Prefer SRT over PGS subtitles in the browser.

## Lessons

- **"The server is idle and the link is fast" does not mean the stream is
  fast.** Bandwidth is a property of the pipe. Throughput is a property of one
  connection over that pipe, and over a long round trip the congestion control
  decides it.
- **Measure one stream, not the link.** A speed test opens many parallel
  connections and hides exactly this.
- **The proxy access log was the best evidence.** It has the size and duration
  of every chunk, which turns "it froze a few times" into six timestamps.
