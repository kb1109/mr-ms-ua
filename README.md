# Mr. and Mrs. UA 2026 Real-Time Scoring and Tabulation System
### University of the Assumption — Official Pageant Tabulation Platform
*Tagline: "Elegance · Confidence · Excellence"*

---

## 🌟 Overview

The **Mr. and Mrs. UA 2026 Real-Time Scoring and Tabulation System** is an enterprise-grade, secure, and responsive web application engineered for the annual pageant of the **University of the Assumption**. It provides a centralized digital platform for managing contestants, capturing confidential judge scores, automatically computing mathematical weighted aggregates, and publishing verified official results in real time.

---

## 🏗️ Architecture & Tech Stack

- **Backend:** Node.js + Express
- **Database:** SQLite via `better-sqlite3` (with WAL mode enabled and foreign keys strictly enforced). The schema (`/backend/database/schema.sql`) uses standard ANSI SQL types for effortless portability to MySQL or MariaDB.
- **Real-Time Engine:** Server-Sent Events (SSE) via `/api/realtime/stream` with automatic heartbeat and reconnection handling, updating tabulator and administrator dashboards instantly upon score submissions.
- **Frontend:** Pure semantic HTML5, modular CSS3 (CSS Variables, Flexbox, CSS Grid), and modern vanilla JavaScript organized in separate, maintainable files.
- **Security & Cryptography:**
  - **Password Hashing:** `bcryptjs` with cost factor 12.
  - **Data at Rest Encryption:** Node.js built-in `crypto` AES-256-GCM authenticated encryption for confidential judge remarks and database backups.
  - **Integrity Seals:** SHA-256 cryptographic hashing per score record, final result set, and CSV export. Includes tamper-detection scanning.
  - **Headers & Rate Limiting:** `helmet` CSP, CORS, `express-rate-limit`, and account lockout after repeated failed logins.

---

## 📁 Project Directory Structure

```text
/mr-mrs-ua
  /backend
    server.js                     # Express app setup, SSE stream, security headers & routing
    /config
      db.js                       # SQLite initialization, WAL mode & auto-schema migration
      env.example                 # Template for required environment variables
    /routes
      auth.js                     # Login, lockout handling, profile & password change
      users.js                    # Admin user management & judge category assignments
      contestants.js              # Candidate registration & photo upload handling (multer)
      categories.js               # Mr. UA & Mrs. UA categories
      criteria.js                 # Judging criteria & 100% total weight validation
      scores.js                   # Confidential judge scoring & admin score unlock
      results.js                  # Public official results & live staff standings
      reports.js                  # CSV export & printable PDF reports with SHA-256 seal
      audit.js                    # Comprehensive system audit log viewer
      system.js                   # Encrypted backups & SHA-256 database tamper check
    /middleware
      auth.js                     # JWT token extraction and session verification
      rbac.js                     # Role-Based Access Control (Admin, Judge, Tabulator)
      validate.js                 # Express-validator error handler
      auditLogger.js              # Structured system audit logging
    /services
      tabulation.js               # Weighted score math, aggregate averages & tie-breaker
      crypto.js                   # AES-256-GCM cipher & SHA-256 cryptographic hasher
      backup.js                   # Online SQLite snapshotting & AES-256-GCM backup generator
      realtime.js                 # Server-Sent Events (SSE) client broadcaster
    /database
      schema.sql                  # Database schema (portable to MySQL)
      seed.js                     # Initial seeder (demo users, criteria, candidates)
    /uploads                      # Uploaded candidate portraits
  /frontend
    /pages
      index.html                  # Public homepage matching UA pageant mockup
      login.html                  # Role login portal with quick demo buttons
      admin.html                  # Administrator management console
      judge.html                  # Confidential judge scoring dashboard
      tabulator.html              # Real-time tabulation matrix & verification console
      results.html                # Official winners announcement & staff live standings
    /css
      base.css                    # CSS reset, typography (Playfair Display & Inter)
      theme.css                   # Navy (#0B2A5B), Gold (#F2B93B), gradients & shadows
      components.css              # Header, buttons, cards, wave dividers & modals
      dashboard.css               # Admin, judge, and tabulator UI layouts & matrix
      responsive.css              # Mobile-first responsiveness & touch controls
    /js
      api.js                      # Unified fetch API client with JWT injection
      auth.js                     # Session management & client route guards
      home.js                     # Dynamic contestant showcase & category filters
      admin.js                    # Admin actions (users, criteria 100% check, unlock)
      judge.js                    # Real-time scoring sliders, review modal & locking
      tabulator.js                # Live SSE tabulation listener, tie-break & reports
      results.js                  # Winner spotlight, rankings & staff view toggle
      realtime.js                 # SSE EventSource listener & live pulsating indicator
      utils.js                    # Toast alerts, modals, number & date formatters
    /assets
      logo.svg / logo.png         # University of the Assumption official seal
      mr_candidate_*.svg          # Mr. UA candidate portrait graphics
      mrs_candidate_*.svg         # Mrs. UA candidate portrait graphics
  /backups                        # Encrypted .enc database backup storage
  test.js                         # Automated 29-step end-to-end test suite
  package.json                    # Project configuration & start scripts
  README.md                       # Complete documentation
```

---

## 🖥️ Running as a Standalone Desktop Executable (.exe)

You can run the platform as a **full native Windows desktop application (.exe)**:

1. **Native Executable:** Double-click [**`app.exe`**](file:///e:/New%20folder/app.exe) or [**`Mr-and-Mrs-UA-2026.exe`**](file:///e:/New%20folder/Mr-and-Mrs-UA-2026.exe) in `E:\New folder`.
2. **Desktop Shortcut:** Double-click the **`Mr and Mrs UA 2026`** shortcut directly on your Windows Desktop.

When launched:
- It automatically verifies the backend engine and starts it silently if not already running.
- It displays a dedicated, frameless/clean native window (1366x868) with University of the Assumption pageant branding.
- Closing the window cleanly shuts down the background server.

---

## 🚀 Quick Start Guide

### 1. Installation
In the root directory or inside `mr-mrs-ua/`:
```bash
npm install
```

### 2. Database Initialization & Seeding
Populate default categories, criteria, contestants, and demo accounts:
```bash
npm run seed
```

### 3. Run Automated End-to-End Test Suite
Verify that all 29 tests pass (authentication, lockout, RBAC, criteria math, AES-256 encryption, judge locking, unlock workflow, verification, finalization, and backups):
```bash
npm test
```

### 4. Start the Application
```bash
npm start
```
The server will start on `http://localhost:3000`.

---

## 🌐 Application URLs

| Page | URL | Description |
| :--- | :--- | :--- |
| **Homepage** | `http://localhost:3000/` | Public homepage featuring the stage-light banner, Program Highlights, and Contestants |
| **Login Portal** | `http://localhost:3000/pages/login.html` | Unified login for Administrators, Judges, and Tabulators |
| **Administrator Console** | `http://localhost:3000/pages/admin.html` | Matrix monitor, user management, criteria weights, audit logs, backups |
| **Judge Scoring Console** | `http://localhost:3000/pages/judge.html` | Confidential scoring sliders, review summary, and locked submissions |
| **Tabulator Console** | `http://localhost:3000/pages/tabulator.html` | Real-time live tabulation, tie detection, verification, CSV/PDF export |
| **Official Results** | `http://localhost:3000/pages/results.html` | Public winners announcement (unlocked after admin finalization) |

---

## 📋 System Turnover & Administrator Handover Guide

> [!IMPORTANT]
> The database has been reset and prepared for official production turnover. All demo contestants, test scores, demo judges, and test audit logs have been wiped. Only the official categories, default criteria (totaling 100%), and a clean primary Administrator account exist.

### 1. Primary Administrator Credentials
| Role | Username | Temporary Password | Status | Next Step |
| :--- | :--- | :--- | :--- | :--- |
| **Primary Administrator** | `admin` | `AdminPass123!` | Active | Change password immediately upon first login |

---

### 2. Administrator Event Setup Workflow (Step-by-Step)

The Pageant Organizing Committee Administrator should follow these steps to configure the live event:

1. **Log In:**
   - Launch `app.exe` or `Mr-and-Mrs-UA-2026.exe`.
   - Log in using `admin` / `AdminPass123!`.

2. **Change Administrator Password:**
   - Go to the **User Accounts & Roles** tab.
   - Update your password to a strong, secret phrase for the live event.

3. **Verify / Adjust Judging Criteria & Weights:**
   - Go to the **Criteria & Weights** tab.
   - Verify the criteria names, descriptions, and percentage weights for Mr. UA and Mrs. UA.
   - *Requirement:* The weights for each category must equal **exactly 100.0%**. The system automatically enforces this mathematical constraint.

4. **Register Official Candidates:**
   - Go to the **Contestant Management** tab.
   - Click **＋ Register Candidate**.
   - Enter each contestant's official candidate number, full name, college department, biography, and upload their portrait photo.
   - Repeat for both Mr. UA 2026 and Mrs. UA 2026 candidates.

5. **Create Official Judge & Tabulator Accounts:**
   - Go to the **User Accounts & Roles** tab.
   - Click **＋ Create New User**.
   - Create accounts for each official judge (select role **Judge**) and official tabulator (select role **Tabulator**).
   - Enter their academic/professional title and brief bio.

6. **Assign Judges to Categories:**
   - In the **Judge Category Assignments** sub-panel, assign which judges evaluate Mr. UA, Mrs. UA, or both.

7. **Event Night — Live Scoring & Monitoring:**
   - Judges log in with their assigned accounts on laptops/tablets and enter scores per criterion. Once submitted, their scores are cryptographically locked and encrypted with AES-256-GCM.
   - The Tabulator and Administrator consoles update in real time via Server-Sent Events (SSE).
   - If a judge makes an honest clerical mistake, the Administrator can officially click **Unlock** on the Live Matrix to allow a re-submission with full audit tracking.

8. **Tabulation Verification & Finalization:**
   - Once all assigned judges submit scores for all contestants, the status indicators turn **✓ Complete**.
   - The Board of Tabulators reviews the aggregate rankings and marks the category **Verified**.
   - The Administrator officially clicks **Finalize & Publish Official Results**.

9. **Public Results & Exporting Sealed Records:**
   - Once finalized, the public [**Results Page**](http://localhost:3000/pages/results.html) reveals the official winners and standings with gold highlight crowns.
   - The Tabulator can download the official **CSV Export** and printable PDF sheets, each stamped with an immutable **SHA-256 integrity hash**.

10. **Database Archival Backup:**
    - In the **Database & Backups** tab, click **Create Encrypted Backup Now** to generate a timestamped, AES-256-GCM encrypted `.enc` snapshot for university historical records.

---

### 3. Database Utility Commands

| Command | Action |
| :--- | :--- |
| `npm run turnover` | Resets the system to a clean production state (zero contestants, zero scores, 1 admin). |
| `npm run seed` | Re-populates demo candidates, demo judges, and sample data for evaluation or rehearsal. |
| `npm test` | Executes the complete 29-step automated test suite. |

---

## 📐 Tabulation Mathematical Formula

The scoring system calculates contestant standing using a two-stage formula:

### 1. Judge Weighted Score
For a given judge $j$ evaluating contestant $c$ across $N$ criteria:
$$\text{Weighted Score}_{j, c} = \sum_{k=1}^{N} \left( \text{Raw Score}_{j, c, k} \times \frac{\text{Criterion Weight \%}_k}{100} \right)$$

### 2. Final Aggregate Score
When all $M$ assigned judges have submitted scores for the category:
$$\text{Final Aggregate Score}_c = \frac{1}{M} \sum_{j=1}^{M} \text{Weighted Score}_{j, c}$$

### 3. Incomplete Status Rule
- A contestant is considered **Complete** if and only if **all assigned judges** have submitted scores for **all criteria**.
- If any score is missing, the contestant's rank is shown as `Incomplete` and omitted from official ranking until all judge submissions are locked.

---

## ⚖️ Official Judging Criteria & Weights

Default criteria are seeded as editable placeholders and can be adjusted by the Administrator:

### Mr. UA 2026 Criteria (Total: 100%)
1. **Poise and Personality:** `25%` (Bearing, confidence, charm, and natural stage rapport)
2. **Intelligence and Q&A:** `30%` (Clarity of thought, articulation, depth, and relevance)
3. **Stage Presence:** `20%` (Mastery of runway, charismatic projection, audience connection)
4. **Formal Wear / Attire:** `25%` (Elegance of fit, carriage, grooming, and aesthetic harmony)

### Mrs. UA 2026 Criteria (Total: 100%)
1. **Poise and Personality:** `25%` (Grace, warmth, authenticity, and sophisticated demeanor)
2. **Intelligence and Q&A:** `30%` (Substance, conviction, fluency, and wit in Q&A)
3. **Beauty of Face and Figure:** `20%` (Physical radiance, posture, aesthetic balance, charm)
4. **Formal Wear / Attire:** `25%` (Regal poise, styling, gown execution, and catwalk elegance)

*The administrator criteria manager enforces that total weights per category must equal exactly 100.0% before scoring commences.*

---

## 🏆 Tie-Breaking Business Logic

When two or more completed contestants achieve identical final aggregate scores:
1. **Primary Tie-Break (Criterion Priority):** The candidate with the higher average score in the highest-weighted criterion (**Intelligence and Q&A at 30%**) is awarded the higher rank.
2. **Secondary Tie-Break:** If still tied, the next highest-weighted criterion (**Formal Wear / Attire at 25%**) is evaluated.
3. **Tied Standings:** If all criteria averages are identical, contestants share the rank (e.g., `T-1`, `T-1`, with the subsequent contestant ranked `3`).
4. **Manual Admin Override:** The Administrator has the authority to apply a manual tie-break resolution with full audit logging.

---

## 🛡️ Security Features & Cryptography

1. **Role-Based Access Control (RBAC):** Middleware checks verify every protected endpoint. Judges cannot query other judges' scores; Tabulators cannot submit judge scores; Public users cannot view unfinalized standings.
2. **AES-256-GCM Encryption at Rest:**
   - Judge confidential remarks/notes are encrypted with AES-256-GCM before database insertion.
   - Database backups are exported as encrypted `.enc` archives using an authenticated cipher.
3. **SHA-256 Cryptographic Tamper-Detection:**
   - Each submitted score is signed with a SHA-256 hash calculated over `judge_id:contestant_id:criterion_id:score:submitted_at`.
   - The Administrator can execute the **SHA-256 Integrity Check** at any time to detect direct, out-of-band database tampering.
4. **Account Lockout & Brute-Force Defense:**
   - Accounts are automatically locked for 15 minutes after 5 consecutive failed login attempts.
   - Administrators can manually unlock accounts.
5. **Audit Logging:** Every critical action (login, logout, failed attempt, score submission, score unlock, criteria change, result verification, finalization, export, and backup) is permanently recorded with user ID, username, action, IP address, and timestamp.
