# Coding Assessment MVP Design

## Goal

Build a resume-ready coding assessment platform in two to three days. An admin creates assessments, questions, and hidden test cases. A candidate receives a stable random subset of questions and submits JavaScript, Python, or C++ source code. Submissions are processed asynchronously by a worker in short-lived, resource-constrained Docker containers.

The project demonstrates a scale-ready architecture, but it does not claim production-grade sandbox security or proven support for thousands of concurrent candidates.

## Scope

### Required MVP

- Admin and candidate roles.
- Admin CRUD for questions, test cases, and one assessment.
- Standard-input/standard-output questions only.
- Stable random assignment when a candidate starts an attempt.
- Candidate code editor and submission history.
- Idempotent submission API, one active submission per question, cooldown, and maximum attempt count.
- PostgreSQL as the permanent source of truth.
- Redis and BullMQ for asynchronous execution jobs.
- A separately runnable Node.js worker.
- Python and C++ runner images.
- Compile error, runtime error, wrong answer, accepted, time-limit, memory-limit, and internal-error verdicts.
- CPU, memory, process, output, wall-clock, filesystem, privilege, and network restrictions.
- Polling for result updates.
- Automated unit, API, and Docker integration tests for the critical path.
- Docker Compose for PostgreSQL and Redis and a documented local startup workflow.

### Explicitly deferred

- Kubernetes and implemented autoscaling.
- Production-grade hostile-code isolation such as microVMs or gVisor.
- More than two runner languages.
- Function-style LeetCode harnesses.
- WebSockets, plagiarism detection, proctoring, billing, analytics, multi-region deployment, and compile caching.
- Custom checker programs, interactive problems, and partial scoring.

## Technology

- Current Node.js LTS with JavaScript ES modules.
- React and Vite for the browser application.
- Monaco Editor for candidate source editing.
- Express for the HTTP API.
- Zod for request validation.
- PostgreSQL through the `pg` driver and explicit SQL migrations.
- Redis and BullMQ for the execution queue.
- Dockerode for structured Docker Engine calls.
- Vitest and Supertest for tests.
- Docker Compose for local PostgreSQL and Redis.

## Architecture

The codebase is a modular monolith with three runtime processes: React frontend, stateless Express API, and execution worker. The API never executes candidate code and never waits for judging to complete. It validates a submission, writes a `QUEUED` record transactionally, publishes its identifier to BullMQ, and returns HTTP 202.

Workers read jobs from Redis, atomically claim the corresponding PostgreSQL submission, retrieve hidden tests, and ask Docker to create a fresh restricted container. Python is interpreted directly. C++ is compiled once and the resulting binary is run against test cases sequentially. The worker stores only durable status and results in PostgreSQL; Redis can be recreated without losing assessment records.

Adding worker processes increases judge capacity without changing API code. Queue backlog absorbs short bursts. This is the project's scale-ready boundary.

## Submission State Machine

Valid transitions are:

```text
QUEUED -> RUNNING -> ACCEPTED
                  -> WRONG_ANSWER
                  -> COMPILATION_ERROR
                  -> RUNTIME_ERROR
                  -> TIME_LIMIT_EXCEEDED
                  -> MEMORY_LIMIT_EXCEEDED
                  -> INTERNAL_ERROR
```

A worker may claim only a `QUEUED` submission. Retried BullMQ deliveries must observe a terminal state and exit without executing the code again.

## Submission Controls

- Clients provide an `Idempotency-Key`. `(candidate_id, idempotency_key)` is unique.
- A database transaction checks attempt ownership, expiry, question assignment, supported language, code size, cooldown, attempt count, and absence of an active submission.
- A partial unique index permits at most one `QUEUED` or `RUNNING` submission for one candidate attempt and question.
- Default maximum: 20 submissions per question.
- Default cooldown: five seconds between accepted requests.
- Maximum source length: 64 KiB.

Frontend button disabling is only a usability feature. Backend constraints remain authoritative.

## Runner Contract

Language adapters expose a filename, Docker image, compile command when applicable, and run command. The executor accepts source code, language, tests, time limit, and memory limit, then returns a terminal verdict with passed count, runtime, memory when available, and sanitized compiler/runtime output.

Each container must use:

- No network.
- Non-root user.
- Dropped Linux capabilities.
- `no-new-privileges`.
- Read-only root filesystem.
- Small writable tmpfs workspace.
- CPU and memory limits.
- PID/process limit.
- Host-controlled wall-clock timeout followed by forced removal.
- Maximum captured stdout/stderr of 64 KiB.
- No secrets and no Docker socket.

The worker process alone may access Docker. This Docker-based sandbox is an MVP learning implementation, not a sufficient security boundary for arbitrary hostile public traffic.

## Output Evaluation

Normalize CRLF to LF, trim trailing whitespace from each line, and remove trailing empty lines. Compare normalized output exactly. Stop on the first failed hidden test. Return counts to candidates, but never return hidden inputs or expected outputs.

## Data Model

- `users`: identity, password hash, and `ADMIN` or `CANDIDATE` role.
- `questions`: prompt, supported languages, time/memory limits, and submission limit.
- `test_cases`: question relationship, input, expected output, and sample/hidden flag.
- `assessments`: title, active window, duration, and questions-per-candidate.
- `assessment_questions`: selectable question pool.
- `attempts`: one candidate's timed assessment session.
- `attempt_questions`: stable random assignment saved at attempt creation.
- `submissions`: code, language, state, verdict, attempt number, timing, and summarized result.

## HTTP Surface

- `POST /api/auth/login`
- `POST /api/admin/questions`
- `PUT /api/admin/questions/:id`
- `POST /api/admin/questions/:id/test-cases`
- `POST /api/admin/assessments`
- `POST /api/admin/assessments/:id/questions`
- `POST /api/assessments/:id/start`
- `GET /api/attempts/:id`
- `POST /api/attempts/:attemptId/questions/:questionId/submissions`
- `GET /api/submissions/:id`

## Error Handling

Request errors use stable codes such as `ASSESSMENT_EXPIRED`, `QUESTION_NOT_ASSIGNED`, `SUBMISSION_COOLDOWN`, `ATTEMPT_LIMIT_REACHED`, and `SUBMISSION_IN_PROGRESS`. Internal compiler/runner details are logged server-side; candidate-visible messages are capped and sanitized. A failed publish after the database insert marks the submission `INTERNAL_ERROR`; a repair command may requeue persisted `QUEUED` rows later.

## Verification

- Unit-test normalization, verdict mapping, random assignment, state transitions, and language configuration.
- API-test role checks, expiry, idempotency, cooldown, maximum submissions, and concurrent active-submission rejection.
- Docker integration-test accepted, wrong answer, compilation failure, infinite loop timeout, memory exhaustion, blocked network, and cleanup.
- Run a small load test against the submission endpoint and demonstrate multiple worker processes claiming distinct jobs.
- Report only measured throughput in the README; do not claim support for one thousand users without evidence.

## Delivery Cut Line

The first demonstration must be a vertical slice: seed one assessment, start a candidate attempt, submit Python, process it asynchronously, and display the verdict. C++ and admin polish come afterward. If time expires, retain the queue, worker, Docker constraints, and submission guards; remove visual polish and the second language first.
