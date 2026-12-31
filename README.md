# Quasarlab Docs

Architecture, runbooks, incidents, and command references for my homelab.

Site: [docs.herro.me](https://docs.herro.me/?utm_campaign=github-docs)

## What this is

A working portfolio of how I run a small home K8s + Proxmox lab. The goal is to show how the pieces fit together and how I think about failures, not to be an exhaustive command index. The sections in priority order:

1. **Architecture**: what is where and why.
2. **Incidents**: real failures, walked end to end.
3. **Runbooks**: short fix-it docs derived from real incidents.
4. **Reports**: what one long working session found, fixed and changed.
5. **Lessons Learned**: what whole projects taught me, with two interactive pages.
6. **AI Case Studies**: working with an AI on infrastructure, including where it was wrong.
7. **Decisions (ADRs)**: short notes on tradeoffs taken.
8. **Cheatsheet**: commands and one-liners I actually use, organized by tool.

## Running locally

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
mkdocs build --strict     # what CI gates on
mkdocs serve
```

Then open <http://127.0.0.1:8000>.

## Deploy

**Merging to `main` publishes the site.** On every push to `main`, `.github/workflows/deploy.yml` runs `mkdocs build --strict`, then `mkdocs gh-deploy --force --no-history`. That pushes the rendered site to the `gh-pages` branch, which is the configured Pages source. Do not edit `gh-pages` by hand.

Everything here is world-readable, so run the strict build and check for private details before merging.

The custom domain `docs.herro.me` is set via the `docs/CNAME` file (committed in the source) and propagates into the built site automatically.

The workflow pins Ubuntu 24.04 and Python 3.12.3, and `requirements.txt` pins Pygments to 2.19.2. Newer Pygments breaks plain `text` code fences, so do not bump these casually.
