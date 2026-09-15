# Coding Assessment MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a resume-ready coding assessment MVP that asynchronously judges Python and C++ standard-input/standard-output submissions in restricted Docker containers.

**Architecture:** A React client calls a stateless Express API backed by PostgreSQL. The API persists and queues submissions through Redis/BullMQ; a separate Node.js worker consumes jobs and controls short-lived language containers through Dockerode.

**Tech Stack:** Node.js LTS, JavaScript ES modules, Express, React, Vite, PostgreSQL, `pg`, Redis, BullMQ, Dockerode, Zod, Vitest, Supertest, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-09-15-coding-assessment-mvp-design.md`

## Global Constraints

- Finish a Python vertical slice before adding C++ or UI polish.
- Use standard-input/standard-output problems only.
- The API must never execute candidate code or wait synchronously for judging.
- PostgreSQL is authoritative; Redis carries execution jobs only.
- Candidate containers have no network, no secrets, no Docker socket, no root user, and bounded CPU, memory, PIDs, output, writable storage, and wall time.
- Maximum source length is 64 KiB and maximum captured stdout/stderr is 64 KiB.
- Default cooldown is five seconds and default maximum is 20 submissions per question.
- Never claim production-grade sandbox security or unmeasured concurrency.

---

## Planned File Structure

```text
.
├── package.json                       root scripts for API, worker, and tests
├── .env.example                       documented local variables
├── docker-compose.yml                 PostgreSQL and Redis only
├── database/
│   ├── migrate.js                     ordered SQL migration runner
│   ├── migrations/001_initial.sql     relational schema and constraints
│   └── seed.js                        demo admin, candidate, assessment, and tests
├── backend/
│   ├── src/
│   │   ├── app.js                     Express construction and middleware
│   │   ├── server.js                  API process entry point
│   │   ├── config.js                  validated environment configuration
│   │   ├── db.js                      PostgreSQL pool and transactions
│   │   ├── queue.js                   BullMQ submission producer
│   │   ├── auth.js                    password, JWT, and role middleware
│   │   ├── routes/admin.js            question and assessment authoring
│   │   ├── routes/attempts.js         start/read attempt endpoints
│   │   ├── routes/submissions.js      guarded asynchronous submission endpoint
│   │   └── services/assignments.js    stable random question selection
│   └── test/                           API and service tests
├── worker/
│   ├── src/
│   │   ├── worker.js                  BullMQ consumer entry point
│   │   ├── process-submission.js      claim, evaluate, and persist workflow
│   │   ├── executor.js                Docker lifecycle and resource constraints
│   │   ├── evaluator.js               output normalization and verdict logic
│   │   └── languages.js               immutable Python/C++ adapters
│   └── test/                           unit and Docker integration tests
├── runners/
│   ├── python/Dockerfile               non-root Python runtime image
│   └── cpp/Dockerfile                  non-root C++ compiler/runtime image
└── frontend/
    ├── src/api.js                      browser API wrapper
    ├── src/App.jsx                     routing and session state
    ├── src/pages/AdminPage.jsx         authoring UI
    ├── src/pages/AttemptPage.jsx       question navigation and editor
    └── src/pages/ResultPage.jsx        submission polling and verdict display
```

## Task 1: Bootstrap the API and local infrastructure

**Files:**
- Create: `package.json`
- Create: `.env.example`
- Create: `docker-compose.yml`
- Create: `backend/src/config.js`
- Create: `backend/src/app.js`
- Create: `backend/src/server.js`
- Test: `backend/test/health.test.js`

**Interfaces:**
- Produces: `createApp()` returning an Express application.
- Produces: validated `config` containing `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, and `PORT`.

- [ ] **Step 1: Initialize dependencies and scripts**

Define ESM scripts for `dev:api`, `dev:worker`, `test`, `db:migrate`, and `db:seed`. Install Express, Zod, `pg`, BullMQ, `ioredis`, Dockerode, JWT/password libraries, Vitest, Supertest, and a development process watcher.

- [ ] **Step 2: Write the failing health test**

```javascript
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

describe("GET /api/health", () => {
  it("returns an OK status", async () => {
    const response = await request(createApp()).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });
});
```

- [ ] **Step 3: Run the test and verify failure**

Run: `npm test -- backend/test/health.test.js`

Expected: FAIL because `backend/src/app.js` does not exist.

- [ ] **Step 4: Implement configuration, app construction, and the health route**

Keep `app.listen` in `server.js` so API tests can import the app without opening a port.

- [ ] **Step 5: Start PostgreSQL and Redis**

Run: `docker compose up -d postgres redis`

Expected: both services report healthy through `docker compose ps`.

- [ ] **Step 6: Run the test and commit**

Run: `npm test -- backend/test/health.test.js`

Expected: PASS.

```bash
git add package.json .env.example docker-compose.yml backend
git commit -m "chore: bootstrap coding assessment services"
```

## Task 2: Create the persistent assessment model

**Files:**
- Create: `database/migrate.js`
- Create: `database/migrations/001_initial.sql`
- Create: `database/seed.js`
- Create: `backend/src/db.js`
- Test: `backend/test/database.test.js`

**Interfaces:**
- Produces: `query(text, params)` and `withTransaction(callback)`.
- Produces tables: `users`, `questions`, `test_cases`, `assessments`, `assessment_questions`, `attempts`, `attempt_questions`, and `submissions`.

- [ ] **Step 1: Write a failing database contract test**

Assert that migrations create all eight tables, `submissions.status` rejects unknown states, `(candidate_id, idempotency_key)` is unique, and only one `QUEUED` or `RUNNING` row can exist for an attempt/question pair.

- [ ] **Step 2: Run the database test**

Run: `npm test -- backend/test/database.test.js`

Expected: FAIL because the migration does not exist.

- [ ] **Step 3: Write the SQL migration**

Use UUID primary keys, foreign keys, timestamps with timezone, check constraints for positive limits, a unique attempt per candidate/assessment, a unique attempt-question assignment, a unique idempotency key per candidate, and this partial active-submission constraint:

```sql
CREATE UNIQUE INDEX one_active_submission_per_question
ON submissions (attempt_id, question_id)
WHERE status IN ('QUEUED', 'RUNNING');
```

- [ ] **Step 4: Add explicit transaction support**

`withTransaction(callback)` must acquire a pool client, execute `BEGIN`, call the callback, commit on success, roll back on error, and always release the client.

- [ ] **Step 5: Seed one complete demonstration**

Seed one admin, one candidate, one active assessment, three questions, sample tests, and hidden tests. Make the credentials obvious demo values documented in the README and never reuse them outside development.

- [ ] **Step 6: Recreate the database and verify**

Run: `npm run db:migrate && npm run db:seed && npm test -- backend/test/database.test.js`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add database backend/src/db.js backend/test/database.test.js
git commit -m "feat: add assessment database model"
```

## Task 3: Implement authentication, authoring, and stable assignment

**Files:**
- Create: `backend/src/auth.js`
- Create: `backend/src/routes/admin.js`
- Create: `backend/src/routes/attempts.js`
- Create: `backend/src/services/assignments.js`
- Modify: `backend/src/app.js`
- Test: `backend/test/auth.test.js`
- Test: `backend/test/admin.test.js`
- Test: `backend/test/attempts.test.js`

**Interfaces:**
- Produces: `requireUser`, `requireRole("ADMIN")`, and a login route setting an HTTP-only JWT cookie.
- Produces: `assignQuestions(client, assessmentId, attemptId, count)`.
- Produces: admin question/assessment routes and candidate attempt start/read routes.

- [ ] **Step 1: Write failing authorization tests**

Verify invalid login returns 401, candidate access to `/api/admin/*` returns 403, and admin access succeeds.

- [ ] **Step 2: Implement login and role middleware**

Hash seeded passwords, sign short-lived JWTs, use HTTP-only `SameSite=Lax` cookies, and attach `{ id, role }` to `req.user`.

- [ ] **Step 3: Write failing authoring validation tests**

Verify an admin can create a question with limits and test cases; reject missing descriptions, unsupported languages, non-positive limits, and candidates.

- [ ] **Step 4: Implement minimal authoring routes with Zod**

Keep test cases nested in request/response only for admin routes. Candidate routes must return sample tests and omit hidden input and output.

- [ ] **Step 5: Write failing stable-assignment tests**

Start the same assessment twice as the same candidate and assert the same attempt and question IDs return both times. Assert the assigned count equals `questions_per_candidate` and every question comes from the assessment pool.

- [ ] **Step 6: Implement assignment in one transaction**

Lock or create the attempt, select random question IDs once, insert `attempt_questions`, calculate `expires_at` from the smaller of duration and assessment end, and return saved assignments on later calls.

- [ ] **Step 7: Run and commit**

Run: `npm test -- backend/test/auth.test.js backend/test/admin.test.js backend/test/attempts.test.js`

Expected: PASS.

```bash
git add backend/src backend/test
git commit -m "feat: add assessment authoring and candidate attempts"
```

## Task 4: Guard and queue submissions

**Files:**
- Create: `backend/src/queue.js`
- Create: `backend/src/routes/submissions.js`
- Modify: `backend/src/app.js`
- Test: `backend/test/submissions.test.js`

**Interfaces:**
- Produces: `enqueueSubmission(submissionId)`.
- Produces: `POST /api/attempts/:attemptId/questions/:questionId/submissions` returning `{ submissionId, status: "QUEUED" }` with HTTP 202.
- Produces: `GET /api/submissions/:id` returning candidate-safe state and result fields.

- [ ] **Step 1: Write failing submission-policy tests**

Cover idempotent replay, unassigned question, expired attempt, unsupported language, source over 64 KiB, five-second cooldown, attempt limit, and one active submission. Include two concurrent requests and assert only one active row is created.

- [ ] **Step 2: Implement the transactional submission service**

Within one transaction, lock the attempt/question submission scope, validate all policies, return an existing row for a repeated idempotency key, calculate `attempt_number`, and insert `QUEUED`.

- [ ] **Step 3: Publish only after persistence**

Add a BullMQ job whose `jobId` equals the submission UUID. If publishing fails, update the row to `INTERNAL_ERROR` and return 503. Do not put source code or hidden tests in Redis.

- [ ] **Step 4: Implement candidate-safe result retrieval**

Check submission ownership and return status, verdict, passed/total counts, runtime, memory, and sanitized message. Never return hidden test data.

- [ ] **Step 5: Run and commit**

Run: `npm test -- backend/test/submissions.test.js`

Expected: PASS.

```bash
git add backend/src backend/test/submissions.test.js
git commit -m "feat: add guarded asynchronous submissions"
```

## Task 5: Build the evaluator and language contracts

**Files:**
- Create: `worker/src/evaluator.js`
- Create: `worker/src/languages.js`
- Test: `worker/test/evaluator.test.js`
- Test: `worker/test/languages.test.js`

**Interfaces:**
- Produces: `normalizeOutput(value)` and `outputsMatch(actual, expected)`.
- Produces: `getLanguage("python" | "cpp")` returning `{ image, filename, compile, run }`.

- [ ] **Step 1: Write failing normalization tests**

```javascript
expect(normalizeOutput("a  \r\n b\r\n\r\n")).toBe("a\n b");
expect(outputsMatch("42\n", "42")).toBe(true);
expect(outputsMatch("4 2", "42")).toBe(false);
```

- [ ] **Step 2: Implement deterministic normalization**

Convert CRLF to LF, trim trailing spaces from each line, remove trailing empty lines, and compare exact remaining content.

- [ ] **Step 3: Write failing adapter tests**

Assert Python has no compile command and runs `solution.py`; assert C++ compiles `solution.cpp` once to a fixed output path and then runs the binary. Unknown languages must throw a typed validation error.

- [ ] **Step 4: Implement frozen language configurations**

All filenames and command arguments must be application constants. No candidate-controlled value may become an executable or command argument.

- [ ] **Step 5: Run and commit**

Run: `npm test -- worker/test/evaluator.test.js worker/test/languages.test.js`

Expected: PASS.

```bash
git add worker/src worker/test
git commit -m "feat: define judge evaluator and languages"
```

## Task 6: Execute Python safely enough for the MVP

**Files:**
- Create: `runners/python/Dockerfile`
- Create: `worker/src/executor.js`
- Test: `worker/test/executor.integration.test.js`

**Interfaces:**
- Produces: `executeSubmission({ source, language, tests, timeLimitMs, memoryLimitMb })` returning `{ verdict, passedTests, totalTests, runtimeMs, memoryKb, message }`.

- [ ] **Step 1: Create the non-root Python runner image**

Pin a slim Python base image by version, create a user with no login shell, and set a neutral working directory. Do not install network tools or copy application secrets into the image.

- [ ] **Step 2: Write failing Docker integration cases**

Cover accepted output, wrong output, syntax/runtime error, an infinite loop, output larger than 64 KiB, a process-spawning program, and a network request. Skip with an explicit reason only when Docker is unavailable.

- [ ] **Step 3: Implement temporary workspace lifecycle**

Create a random host directory, write source and one test input at a time, never use user input in a path, and remove the directory in `finally`.

- [ ] **Step 4: Implement Docker restrictions with Dockerode**

Set the image and fixed command through structured arrays. Configure no network, non-root user, dropped capabilities, `no-new-privileges`, read-only root, a size-limited tmpfs workspace, memory and CPU ceilings, PID limit, and disabled restart. Do not use privileged mode.

- [ ] **Step 5: Implement host wall-time and output caps**

Race container completion against `timeLimitMs + 1000`; on timeout kill and remove the container. Stream output into a bounded collector that stops retaining bytes after 64 KiB and assigns an output-limit/runtime verdict.

- [ ] **Step 6: Run the Docker integration tests**

Run: `docker build -t coding-runner-python runners/python && npm test -- worker/test/executor.integration.test.js`

Expected: all Python cases PASS and `docker ps -a` shows no test containers remaining.

- [ ] **Step 7: Commit**

```bash
git add runners/python worker/src/executor.js worker/test/executor.integration.test.js
git commit -m "feat: add restricted Python execution"
```

## Task 7: Connect BullMQ worker to judging

**Files:**
- Create: `worker/src/process-submission.js`
- Create: `worker/src/worker.js`
- Test: `worker/test/process-submission.test.js`
- Test: `worker/test/queue.integration.test.js`

**Interfaces:**
- Consumes: `executeSubmission(...)`, PostgreSQL `query/withTransaction`, and BullMQ job `{ submissionId }`.
- Produces: `processSubmission(submissionId)` and a worker listening on the `submissions` queue.

- [ ] **Step 1: Write failing state-transition tests**

Assert a queued submission becomes running then terminal, an already-terminal duplicate delivery performs no execution, a missing row fails without retry, and unexpected executor failure becomes `INTERNAL_ERROR` with no hidden data exposed.

- [ ] **Step 2: Implement atomic claiming**

Use one conditional update from `QUEUED` to `RUNNING` and continue only when one row is returned. Load the source, constraints, and hidden cases after a successful claim.

- [ ] **Step 3: Persist a terminal result**

Store verdict, passed/total counts, runtime, optional memory, sanitized message, and completion time. Ensure every caught error either produces a terminal row or is intentionally retried by BullMQ.

- [ ] **Step 4: Add BullMQ worker configuration**

Start with concurrency `1`, remove completed jobs after a small retained count, retain failed jobs for inspection, and close Redis/database connections during SIGTERM. Scaling is demonstrated by starting another worker process, not by raising unsafe local concurrency.

- [ ] **Step 5: Run end-to-end queue integration**

Run the API and worker, create a Python submission through HTTP, poll the result, and assert it reaches `ACCEPTED`. Start a second worker and enqueue several distinct jobs; assert each submission executes once.

- [ ] **Step 6: Commit**

```bash
git add worker
git commit -m "feat: process submissions through BullMQ"
```

## Task 8: Deliver the candidate vertical slice

**Files:**
- Create: `frontend/` with Vite React scaffold
- Create: `frontend/src/api.js`
- Create: `frontend/src/App.jsx`
- Create: `frontend/src/pages/AttemptPage.jsx`
- Create: `frontend/src/pages/ResultPage.jsx`
- Test: `frontend/src/AttemptPage.test.jsx`

**Interfaces:**
- Consumes: login, start/read attempt, create submission, and read submission endpoints.
- Produces: candidate flow from login through verdict.

- [ ] **Step 1: Scaffold React and install Monaco**

Remove generated demo content. Configure the development proxy for `/api` and keep all HTTP calls in `api.js`.

- [ ] **Step 2: Write a failing candidate-flow component test**

Mock the API, select a question, edit Python code, click Submit, assert the button is disabled while active, and advance mocked polling from `QUEUED` to `ACCEPTED`.

- [ ] **Step 3: Implement the smallest usable attempt page**

Show assessment countdown, question navigation, prompt, sample tests, language selector, Monaco editor, Submit button, active status, and last verdict. Poll every 1500 ms only while status is `QUEUED` or `RUNNING`.

- [ ] **Step 4: Verify browser flow manually**

Seed the database, log in as the candidate, start the assessment, submit the provided accepted Python solution, and verify the UI displays `ACCEPTED` without revealing hidden tests.

- [ ] **Step 5: Commit**

```bash
git add frontend
git commit -m "feat: add candidate coding flow"
```

## Task 9: Add C++ and the minimal admin page

**Files:**
- Create: `runners/cpp/Dockerfile`
- Modify: `worker/src/languages.js`
- Modify: `worker/src/executor.js`
- Create: `frontend/src/pages/AdminPage.jsx`
- Test: `worker/test/cpp.integration.test.js`
- Test: `frontend/src/AdminPage.test.jsx`

**Interfaces:**
- Extends: `executeSubmission` with the `cpp` adapter.
- Consumes: existing admin question and assessment endpoints.

- [ ] **Step 1: Write failing C++ compile/run tests**

Cover accepted output, compiler error, runtime error, and timeout. Assert compilation happens once per submission and tests run against the resulting fixed binary.

- [ ] **Step 2: Build the non-root C++ image and compile stage**

Pin a compiler image version, compile with fixed arguments, cap compiler output, and apply a separate compile wall timeout. Execute the binary under the same runtime restrictions as Python.

- [ ] **Step 3: Write a failing admin form test**

Verify the admin can enter a question, limits, sample case, and hidden case, then submit the expected API payload. Verify candidates cannot render or access the page.

- [ ] **Step 4: Implement the minimal authoring form**

Use one page with question fields and repeatable test-case rows. Defer dashboards, rich text, bulk import, and complex styling.

- [ ] **Step 5: Run and commit**

Run: `docker build -t coding-runner-cpp runners/cpp && npm test`

Expected: all tests PASS.

```bash
git add runners/cpp worker frontend
git commit -m "feat: add C++ judging and admin authoring"
```

## Task 10: Verify, document, and measure

**Files:**
- Create: `README.md`
- Create: `scripts/smoke-test.js`
- Create: `scripts/submission-load-test.js`
- Modify: `.env.example`

**Interfaces:**
- Produces: reproducible setup, architecture explanation, security limitations, and measured demonstration results.

- [ ] **Step 1: Write an automated smoke test**

The script logs in, starts the seeded attempt, submits Python with a unique idempotency key, polls with a bounded deadline, and exits nonzero unless the verdict is `ACCEPTED`.

- [ ] **Step 2: Run full verification**

Run: `npm test`

Run: `npm run smoke`

Run: `docker ps -a`

Expected: tests PASS, smoke verdict is `ACCEPTED`, and no judge containers remain.

- [ ] **Step 3: Measure the API and queue path**

Send a bounded number of concurrent submission requests across distinct seeded candidates/questions. Record accepted request rate, queue depth, completion time, machine specification, worker count, and failures. Do not present this as a 1,000-user result.

- [ ] **Step 4: Write the README**

Document setup commands, credentials, architecture, state machine, Docker restrictions, measured results, threat-model limitations, and how multiple workers would be deployed. Include a three-minute demo script suitable for an interview.

- [ ] **Step 5: Final clean-clone verification and commit**

From a clean checkout, follow only the README and confirm setup and smoke test work.

```bash
git add README.md scripts .env.example
git commit -m "docs: add reproducible demo and measured results"
```

## Three-Day Execution Cut Line

### Day 1: Tasks 1–4

End the day only when an authenticated candidate can start a stable attempt and receive HTTP 202 for a guarded queued submission.

### Day 2: Tasks 5–7

End the day only when a queued Python submission reaches a correct terminal verdict through a restricted Docker container.

### Day 3: Task 8, then 9–10 as time allows

Candidate UI comes first. Add C++ second. Add the admin form third. Spend the final hours on tests, README, a recorded/measurable demonstration, and cleanup.

If behind schedule, ship Tasks 1–8 plus the verification portion of Task 10. A complete Python vertical slice with honest documentation is stronger than two incomplete languages.
