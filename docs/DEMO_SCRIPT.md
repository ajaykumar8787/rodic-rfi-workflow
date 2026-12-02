# 3–5 Minute Screen Recording Demo Script

Follow this sequence while recording your backup screen demo (3–5 minutes total):

## 0:00 – 0:40 | System Overview & Seeded Dashboard
1. Open the app (`http://localhost:3000` via Docker Compose or `http://localhost:3001` local).
2. Show the **1-click Login** screen and sign in as **PM (`pm@rodic.dev`)**.
3. On **Progress Dashboard (`PKG-1`)**:
   - Point out that `km done` is calculated strictly from approved RFIs (`EMB: 11.0`, `SG: 9.0`, `GSB: 6.5`, `WMM: 4.0`, `DBM: 3.0`, `BC: 2.0`).
   - Show **Planned vs Actual** chart and **Days Behind** schedule indicator.
   - Toggle **Stuck Stretches** (`>30d Next Layer` and `>48h Inspection Wait`).
   - Click **Weekly Progress PDF** to show instant PDF report generation, and test the **As-On Date** historical filter.

## 0:40 – 1:20 | Interactive Strip View & PNG Export
1. Switch to **Chainage Strip View**.
2. Zoom to `2x`, click a colored segment (e.g., `PKG-1/WMM/0002` Partly approved) to show the intersecting RFIs drawer.
3. Click **Export PNG** to download the strip diagram image.

## 1:20 – 2:45 | Exact Panel Test Scenario (`10+000` to `11+000`)
1. Switch role in top bar to **Contractor (`contractor@rodic.dev`)** → go to **RFI Register**.
2. Raise & submit **GSB** on `10+000` to `10+500` and **GSB** on `10+700` to `11+000` (Embankment & Subgrade are already approved on `10+000`–`11+500`).
3. Switch role to **Engineer 1 (`engineer1@rodic.dev`)** → open both GSB RFIs: `Schedule` → `Mark Inspected` → `Approve Full Range`.
4. Switch back to **Contractor**: try to raise **WMM** for `10+000` to `11+000`.
   - **Highlight the server refusal error**: `"GSB not approved on 10+500 to 10+700"`.
5. Now raise **WMM** for `10+000` to `10+500`.
6. Switch to **Engineer 1**: `Schedule` → `Mark Inspected` → click **Partial Approval (Split)**, enter `10+000` to `10+300`, reason `"Compaction failed beyond 10+300"`, and confirm.
   - Show that `/R1` (`10+300` to `10+500`) is automatically created in `Rejected` status.
   - Check Dashboard: **WMM km done increased by exactly `0.300 km`** (`4.000` → `4.300 km`).

## 2:45 – 3:35 | Two Engineers Acting Simultaneously (Concurrency Test)
1. Open **two browser windows side-by-side**:
   - Browser A logged in as **Engineer 1 (`engineer1@rodic.dev`)**.
   - Browser B (Incognito) logged in as **Engineer 2 (`engineer2@rodic.dev`)**.
2. Open `PKG-1/BC/0002` (status `Inspected`, `v1`) in **both** windows.
3. Click **Approve Full Range** in Browser A and immediately in Browser B.
   - Browser A succeeds (`200 OK`, status becomes `Approved`, `v2`).
   - Browser B shows the **Concurrency Conflict** banner (`409 Conflict`: `"Conflict: RFI PKG-1/BC/0002 was already modified by another user..."`).

## 3:35 – 4:25 | Variants Showcase & Immutable Audit Trail
1. Open **Admin & Variant Rules** and highlight all 4 toggleable variants (A: Curing Time, B: Revoked Approval, C: Realignment, D: Minimum Length).
2. Switch package selector to **`PKG-2`** to show **Variant C Realignment (`14+600 → 14+450`)** marker on the Strip View and **Variant A / D** validation.
3. Open **Immutable Audit Trail** tab to show every state change, partial split, and conflict-free history logged with actor, role, old/new value, and timestamp.
