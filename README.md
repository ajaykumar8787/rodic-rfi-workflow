# Assignment 4: Road RFI Workflow & Layer-Wise Progress Monitoring

A full-stack highway construction **Request for Inspection (RFI)** and **Layer-Wise Progress Monitoring** platform where **approved RFIs are the single source of truth for physical progress**.

The server strictly enforces the bottom-to-top construction layer hierarchy (`Embankment → Subgrade → GSB → WMM → DBM → BC`) along road chainages (`km+m`), handles partial approvals with automatic `/R1` revision splitting, prevents concurrent engineer decision races via optimistic locking, and derives planned-vs-actual analytics, days behind, strip views, and stuck-stretch alerts directly from approved RFIs.

---

## Quick Start (One Command)

### Option A — Docker Compose (PostgreSQL + Backend + Frontend)
```bash
docker compose up --build
```
- **Frontend UI**: http://localhost:3000
- **Backend API**: http://localhost:3001/api/health
- **Database**: PostgreSQL 16 (automatically initialized & seeded with sample packages, users, RFIs, and monthly plans on first boot).

### Option B — Local One-Command Start (Node.js 22+, Zero External DB Needed)
```bash
npm run install:all
npm start
```
Or on Windows PowerShell:
```powershell
.\start.ps1
```
- **App & API**: http://localhost:3001 (uses Node.js built-in SQLite in WAL mode + serves the built React SPA).

---

## Demo Accounts (Password: `password123`)

A **1-click Login & Top-Bar Quick Role Switcher** is included for rapid evaluation:

| Role | Name | Email | Capabilities |
| :--- | :--- | :--- | :--- |
| **Contractor** | Ramesh Infra Pvt Ltd | `contractor@rodic.dev` | Raise RFIs, submit drafts, rectify & resubmit rejected RFIs (`/R1`, `/R2`) |
| **Engineer 1** | Er. A. Sharma | `engineer1@rodic.dev` | Schedule, inspect, approve, reject, partially approve (split), revoke (Var B) |
| **Engineer 2** | Er. P. Verma | `engineer2@rodic.dev` | Second engineer account for simultaneous two-browser concurrency testing |
| **PM** | S. Nair (PM) | `pm@rodic.dev` | Upload monthly plans (CSV/JSON), monitor dashboard, download weekly PDF |
| **Admin** | System Admin | `admin@rodic.dev` | Manage 20 km packages, layer hierarchy order, users, and Variant A/B/C/D rules |

---

## Tech Stack & Why We Chose It

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS | Fast, strongly-typed SPA with custom SVG/Canvas visualizations (Chainage Strip View + PNG export, Planned vs Actual cumulative charts) without heavy runtime bloat. |
| **Backend** | Node.js 22, Express, TypeScript, Zod | Shared TypeScript types with frontend, strict schema validation, clean async request pipeline, and `pdfkit` server-side weekly PDF generation. |
| **Database** | PostgreSQL 16 (Docker) / Node built-in SQLite WAL (local) | Dual-dialect `DbClient` adapter runs full PostgreSQL in `docker compose up` and zero-config SQLite locally for fast testing and portability. |
| **Testing** | Vitest + Supertest | Fast unit & HTTP integration tests covering chainage intervals, state machine, panel scenarios, variants A–D, and parallel race conditions. |

---

## Architecture & Server-Side Guarantees

```
┌─────────────────────────┐      HTTP / JSON (JWT)       ┌──────────────────────────────────┐
│   React + Vite SPA      │ ───────────────────────────► │   Express + TypeScript API       │
│  • Progress Dashboard   │                              │  • Auth & Role Middleware        │
│  • Interactive Strip    │                              │  • Server State Machine          │
│  • RFI Register & Modal │ ◄─────────────────────────── │  • Chainage & Interval Engine    │
│  • PM Plan Uploader     │      400 / 403 / 409 Errors  │  • Optimistic Locking (version)  │
│  • Admin Variant Rules  │                              └────────────────┬─────────────────┘
└─────────────────────────┘                                               │
                                                           DbClient (Transaction + Lock)
                                                                          ▼
                                                         ┌──────────────────────────────────┐
                                                         │  PostgreSQL 16 / SQLite (WAL)    │
                                                         │  packages, layers, rfis,         │
                                                         │  monthly_plans, audit_logs       │
                                                         └──────────────────────────────────┘
```

### 1. Server-Enforced State Machine (`backend/src/domain/stateMachine.ts`)
- Allowed transitions:
  - `Draft → Submitted` (**Contractor**)
  - `Submitted → Scheduled` (**Engineer**)
  - `Scheduled → Inspected` (**Engineer**)
  - `Inspected → Approved | Rejected | Partly approved` (**Engineer**)
  - `Rejected → Submitted` (**Contractor** — creates `/R1`, `/R2`, or advances split `/R1` child)
  - `Approved | Partly approved → Revoked` (**Engineer** — Variant B lab failure revocation)
- Any out-of-order transition returns `400 Bad Request`; any unauthorized role returns `403 Forbidden`.

### 2. Chainage & Layer-Order Engine (`backend/src/domain/chainage.ts`, `rfiRules.ts`)
- **Layer Order Rule**: Before accepting an RFI on `[from, to]` for layer $L$, the server merges all valid approved intervals on layer $L-1$ and subtracts them from `[from, to]`. Any uncovered sub-interval fails with `400` naming the exact missing stretches (e.g., `"GSB not approved on 10+500 to 10+700"`).
- **Non-Overlap Rule**: Open RFIs (`Draft`, `Submitted`, `Scheduled`, `Inspected`) and active approved stretches on the same layer cannot overlap (`409 Conflict`). Touching adjacent endpoints (`10+000–10+500` and `10+500–11+000`) are permitted.
- **Partial Approval Split**: Approving `[appFrom, appTo]` within `[rfiFrom, rfiTo]` sets parent status to `Partly approved` with `approved_linear_from_m..to_m` and atomically spawns `/R1` in `Rejected` status for the exact subtracted remainder `[rfiFrom, rfiTo] \ [appFrom, appTo]`.
- **Overlap-Safe Progress**: `km done` merges all approved intervals via interval union before summing lengths, guaranteeing overlapping historical approvals are never double-counted.

### 3. Two Engineers at Once (Concurrency Control)
- Every RFI carries a monotonic `version` integer.
- All workflow transitions execute inside an atomic database transaction (`SELECT ... FOR UPDATE` in PostgreSQL; serialized `BEGIN IMMEDIATE` mutex in SQLite) using a conditional update (`WHERE id = ? AND version = ?`).
- When two engineers approve the same RFI simultaneously, exactly **one succeeds (`200 OK`)** and the second receives **`409 Conflict`** with the actor/status details and a refresh prompt.

### 4. Planned vs Actual, Days Behind & Stuck Stretches (`backend/src/domain/progress.ts`)
- **Days Behind**: Monthly incremental plans form a piecewise-linear cumulative target curve. When `actual_km < planned_to_date_km`, `days_behind` is computed as the calendar days elapsed since the planned cumulative curve last matched `actual_km`.
- **Stuck Stretches**:
  1. Lower layer approved **> 30 days ago** with uncovered next-layer intervals (`approved_below \ started_above`).
  2. RFIs in `Submitted` or `Scheduled` waiting **> 48 hours** for inspection.

### 5. All 4 Variants Implemented & Configurable
Toggleable per package in **Admin & Variant Rules** (`PKG-1` starts in clean core mode; `PKG-2` showcases Realignment, Curing, and Min Length out of the box):
- **Variant A (Curing Time)**: Per-layer waiting hours (e.g. `GSB: 24h`, `DBM: 72h`) enforced from lower-layer `approved_at`.
- **Variant B (Revoked Approval)**: Engineer revokes an approved stretch on failed lab test; overlapping upper-layer RFIs are flagged `at_risk = true`, `km done` drops immediately, and historical `as_on` queries remain accurate.
- **Variant C (Realignment)**: Chainage equations (e.g. `14+600 BK → 14+450 AH`) map `(chainage_m, zone)` onto monotonic physical linear meters so lengths, overlaps, and the strip view remain exact across jump-backs.
- **Variant D (Minimum Length)**: Enforces minimum RFI length (default `100 m`), automatically permitting `< 100 m` RFIs only when bridging an exact gap between two approved stretches on the same layer.

### 6. Stretch Goals Included
- **Historical `km done` As-On Past Date**: Date picker on Dashboard & Strip View.
- **Weekly Progress PDF per Package**: `GET /api/packages/:id/weekly-report.pdf` powered by `pdfkit`.
- **Export Strip View as PNG**: High-resolution `<canvas>` export directly from the Strip View UI.

---

## Data Model

- **`users`**: `id, name, email, password_hash, role, company, created_at`
- **`packages`**: `id, code, name, contractor_name, start_chainage_m, end_chainage_m, enable_curing_time, enable_revoked_approval, enable_realignment, realignment_equations, enable_min_length, min_length_m, created_at`
- **`layers`**: `id, package_id, code, name, layer_order, curing_hours`
- **`rfis`**: `id, rfi_no, base_rfi_no, revision, parent_rfi_id, superseded_by_rfi_id, is_split_pending_resubmit, package_id, layer_id, chainage_from_m, chainage_to_m, from_zone, to_zone, linear_from_m, linear_to_m, approved_from_m, approved_to_m, approved_linear_from_m, approved_linear_to_m, status, description, inspection_notes, rejection_reason, revocation_reason, at_risk, at_risk_reason, created_by, assigned_engineer_id, version, created_at, updated_at, submitted_at, scheduled_at, scheduled_for, inspected_at, approved_at, revoked_at`
- **`monthly_plans`**: `id, package_id, layer_id, month (YYYY-MM), planned_km, updated_by, updated_at`
- **`audit_logs`**: Append-only table (`id, entity_type, entity_id, entity_ref, action, field_name, old_value, new_value, actor_id, actor_name, actor_role, reason, created_at`) with no update/delete API endpoints.

---

## Key Assumptions

1. **Chainage representation**: Chainages are stored in integer meters (`12+300 = 12300 m`) with half-open intervals `[from, to)` so touching adjacent RFIs (`10+000–10+500` & `10+500–11+000`) do not conflict.
2. **Monthly Plan Units**: Monthly plan uploads specify **incremental planned km per layer per month**, summed cumulatively to compare against cumulative approved km.
3. **Partial Approval Splitting**: When an engineer partially approves `[appFrom, appTo]` inside `[from, to]`, the original RFI transitions to `Partly approved` holding the approved stretch, and the rejected remainder automatically becomes `/R1` in `Rejected` status for Contractor rectification & resubmission.
4. **Test-Readiness of `PKG-1`**: `PKG-1` seeds `0+000–09+500` across layers and pre-approves `Embankment` and `Subgrade` on `10+000–11+500`, leaving `10+000–11+500` clean on `GSB` and `WMM` so the evaluation panel can immediately run the `10+000–11+000` test scenario.

---

## Running Automated Tests

```bash
npm test
```
Test suites in `backend/tests/`:
- `chainage.test.ts` — parsing, interval merging, gap subtraction, touching endpoints, Variant C realignment math.
- `stateMachine.test.ts` — valid transitions, illegal skips (`400`), role enforcement (`403`).
- `rfiWorkflow.test.ts` — full panel scenario (`10+000–11+000` gap refusal, `0.3 km` partial approval, `/R1` resubmission, overlap refusal), Variant A/B/D, stuck stretches, historical `as_on` date, and PDF report generation.
- `concurrency.test.ts` — simultaneous parallel approval by two engineers confirming one `200 OK` and one `409 Conflict`.

---

## Submission Deliverables Included

- **Git Repository**: Full source code, tests, `Dockerfile`s, and `docker-compose.yml`.
- **Presentation (11 Slides)**: `docs/RFI_Workflow_Presentation.pptx`
- **Demo Video Script (3–5 min)**: `docs/DEMO_SCRIPT.md`
