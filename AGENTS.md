## Overview

This is a **WireGuard VPN manager** — a self-hosted web app for managing site-to-site and client VPN configurations.

- `/` - Project root with shared config, Docker, and CI
- `/src/` - Next.js application source
  - `/src/app/` - Next.js App Router pages and API routes
  - `/src/components/` - React UI components (including shadcn-style `/ui/` primitives)
  - `/src/server/` - tRPC router, Prisma DB access, server-side utilities
  - `/src/trpc/` - tRPC client setup
- `/prisma/` - Prisma schema and SQLite migrations

## Stack

- **Next.js 16** + **TypeScript** + **React 19**
- **tRPC 11** for type-safe API procedures
- **Prisma 7** with **better-sqlite3** adapter (SQLite)
- **NextAuth v5 (beta)** with Prisma adapter
- **Tailwind CSS 4.1** for styling
- **react-hook-form** + **zod** for forms and validation
- **Biome** for linting and formatting
- **Vitest** + **React Testing Library** for tests (`npm test` watch, `npm run test:run` once)

## Deployment

The app runs in Docker (single container) via `docker-compose.yaml`. The SQLite database is persisted at `prod.db`. Refer to `docker-compose.yaml` and `Dockerfile` for details.

## Instructions

- Always apply best engineering practices for each framework you're working on.
- If you are planning work and have questions, ask before proceeding.
- For auth, session, or NextAuth-adjacent changes, consult the `better-auth-best-practices` skill.
- For UI component work, consult the `shadcn` and `vercel-react-best-practices` skills.
- For new tests or fixing failing tests, use the `typescript-test-writer` agent.

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues (`lukasz-karolewski/wireguard-manager`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.

## Trust and verification

Work autonomously in this checkout. Read and edit project files, install project dependencies, run local servers, format your changes and run tests. Preserve unrelated edits.

Commit and push only when requested. Get explicit approval before destructive operations, force pushes, production or credential changes, publishing releases or sharing private data externally.

Use `bin/hooks/setup-worktree.sh` for a fresh worktree. Run relevant tests and use `bin/hooks/check.sh --changed` for quick feedback. Git checks staged files at commit and runs `--fast` on push. Fix failures without bypassing checks. For sensitive changes, request [independent review](bin/hooks/README.md) with `bin/hooks/review.sh BASE`.
