# Admin Question Bank and Markdown Authoring Design

## Goal

Build an admin-only question bank where an administrator can create, find, preview, edit, duplicate, archive, and restore coding questions. Questions contain Markdown problem statements, public HTTPS image URLs, Python/C++ availability, execution limits, submission limits, and ordered sample and hidden testcases.

This component extends the existing `POST /api/admin/questions` endpoint into a complete question-authoring vertical slice. Assessment creation, question-to-assessment management, candidate activity monitoring, and result ranking remain separate components.

## Scope

### Included

- Admin sign-in entry and role-based routing to the question bank.
- Paginated question listing with title search and status/language filters.
- Full question detail for authenticated admins, including hidden testcases.
- Create and edit forms with Markdown source and a live candidate-style preview.
- Markdown images supplied as public HTTPS URLs.
- Python and C++ language selection.
- Time, memory, and per-question submission limits.
- Between 2 and 50 ordered testcases, including at least one sample and one hidden case.
- Question duplication for revising a locked question.
- Archive and restore actions without permanent deletion.
- Protection against changing question content after a linked assessment starts.
- Exclusion of archived questions from new random assignment.
- Candidate rendering of the same safe Markdown representation.
- API, database, security, and React component tests.

### Deferred

- Image upload or object storage.
- Draft or autosave support.
- Rich-text/WYSIWYG editing.
- Per-question starter code.
- Custom output checkers, floating-point tolerances, and interactive problems.
- Assessment creation, scheduling, and question-pool editing.
- Candidate activity monitoring, result ranking, and report export.
- Deployment and load testing.

## Chosen Approach

Extend the current Express/PostgreSQL/React application as one vertical slice. PostgreSQL remains authoritative for lifecycle state and locking. Express exposes explicit admin endpoints. React gets a dedicated question-bank page and a reusable safe Markdown renderer shared with the candidate problem view.

A create-only frontend was rejected because it cannot correct mistakes or manage a growing question bank. A general-purpose CMS or rich-text document model was rejected because it adds storage, sanitization, upload, and editor complexity that the MVP does not need.

## Question Lifecycle

Questions have two lifecycle states derived from `archived_at`:

- `ACTIVE`: eligible for future assignment.
- `ARCHIVED`: retained for history but excluded from new assignment.

There is no permanent-delete endpoint. Archiving preserves existing assessment and attempt foreign keys.

Question content becomes locked when any linked assessment has reached its `starts_at` time. A locked question cannot change its title, description, languages, limits, or testcases, even after the assessment ends. The admin duplicates it to create a new editable question. This prevents historical submissions from being interpreted against later testcase or statement changes.

Archive and restore do not change question content. They are rejected while the question is linked to a currently active assessment, because changing assignment eligibility during a live round could shrink its question pool. They are allowed for upcoming or ended assessments. Existing `attempt_questions` continue loading archived questions so candidate history remains readable.

Every mutation uses a transaction and rechecks the relevant assessment schedule using database time. UI lock indicators are explanatory only; PostgreSQL-backed API checks are authoritative.

## Markdown and Images

The database stores the administrator's raw Markdown in the existing `questions.description` column. The supported MVP syntax is headings, paragraphs, emphasis, lists, inline code, fenced code blocks, links, and images.

Raw HTML is not rendered. The React Markdown renderer uses an explicit element allowlist and safe URL transformation. Image sources must be absolute `https://` URLs; `http:`, `data:`, `file:`, protocol-relative, and script-like URLs are rejected by server validation. Rendered images use lazy loading, descriptive alt text, and `referrerPolicy="no-referrer"`.

The editor includes an “insert image” action that writes `![description](https://...)` into the Markdown textarea. It does not upload files or verify that a remote server will remain available. A failed remote image displays its alt text without preventing the rest of the problem from rendering.

External image hosting can observe the requesting IP address even with the referrer removed. This is an accepted limitation of the selected URL-only MVP and should be replaced by controlled object storage before a high-stakes production rollout.

## Data Model Changes

Add an idempotent migration to `questions`:

- `archived_at TIMESTAMPTZ NULL`
- `archived_by UUID NULL REFERENCES users(id) ON DELETE SET NULL`

Retain the existing `created_at` and `updated_at` fields. Content updates set `updated_at = NOW()`. Archive and restore also update `updated_at`; restore clears both archive fields.

Add indexes supporting the list and lifecycle checks:

- `questions_active_created_idx` on `created_at DESC` where `archived_at IS NULL`.
- `questions_archived_created_idx` on `created_at DESC` where `archived_at IS NOT NULL`.
- `assessment_questions_question_idx` on `question_id`.

Title search uses a case-insensitive contains match for the MVP. Pagination bounds the query cost. A trigram index can be added during measured deployment work if question-bank size makes it necessary.

## Validation Contract

A complete question payload contains:

- `title`: trimmed, 1–200 characters.
- `description`: trimmed Markdown, 1–50,000 characters.
- `supportedLanguages`: a unique non-empty subset of `python` and `cpp`.
- `timeLimitMs`: integer from 50 through 30,000.
- `memoryLimitMb`: integer from 16 through 1,024.
- `maxSubmissions`: integer from 1 through 100.
- `testCases`: 2–50 entries.
- Each testcase input and expected output: at most 65,536 bytes each.
- At least one testcase has `isSample: true` and at least one has `isSample: false`.

The server validates character limits, UTF-8 byte limits, duplicate languages, testcase composition, and Markdown image schemes. The frontend mirrors these checks for immediate feedback, but server validation is final.

An authenticated admin question request may be as large as 8 MiB so 50 non-trivial cases can be saved atomically. The admin router authenticates and authorizes the cookie before invoking its larger JSON parser. Public authentication, candidate, and submission routes retain the existing 70 KiB body limit.

## HTTP API

Every route below requires an authenticated `ADMIN`.

### List questions

`GET /api/admin/questions?search=&status=active|archived|all&language=python|cpp&page=1&pageSize=20`

The default status is `active`; default page size is 20 and maximum is 100. The response contains summary rows and pagination metadata. Summary rows include lifecycle state, lock state, languages, limits, sample/hidden counts, and timestamps, but not testcase input or expected output.

### Read one question

`GET /api/admin/questions/:questionId`

Returns the complete admin representation, including ordered sample and hidden testcase data, lifecycle state, lock state, and the first locking assessment summary when applicable.

### Create

`POST /api/admin/questions`

Creates the question and all testcases in one transaction. The existing endpoint is retained with the stricter validation contract and returns the full admin representation.

### Edit

`PUT /api/admin/questions/:questionId`

Uses a complete replacement payload. The transaction locks the question row, checks content-lock status, updates the question, replaces its testcase rows in submitted order, and returns the full representation. Partial content updates are deliberately excluded so testcase replacement remains simple and atomic.

### Duplicate

`POST /api/admin/questions/:questionId/duplicate`

Copies all content and testcases into a new active, unlocked question. The copied title receives a ` (Copy)` suffix, trimmed to the title limit. The new question is not attached to any assessment.

### Archive or restore

`PATCH /api/admin/questions/:questionId/status`

Accepts `{ "archived": true }` or `{ "archived": false }`. The transaction rejects changes that would affect a currently active linked assessment.

## Response and Error Safety

Candidate APIs continue selecting only sample testcases. They never return hidden inputs, hidden expected outputs, hidden testcase counts, or admin-only lifecycle metadata.

Admin list responses do not return testcase contents, limiting accidental exposure and response size. Full testcase contents are available only from the admin detail endpoint.

Expected domain errors are:

- `QUESTION_NOT_FOUND` → 404.
- `QUESTION_LOCKED` → 409 for content changes after a linked assessment starts.
- `QUESTION_IN_ACTIVE_ASSESSMENT` → 409 for archive/restore during a live linked assessment.
- `VALIDATION_ERROR` → 400 with field paths.
- `FORBIDDEN` → 403.

Malformed JSON and oversized admin bodies return sanitized 400/413 responses. Unexpected failures use the existing `INTERNAL_ERROR` response and do not return SQL details.

## Backend Structure

The existing admin router is split so route wiring, validation, and persistence do not accumulate in one file:

- `backend/src/routes/admin.js`: router composition and HTTP responses.
- `backend/src/validation/questions.js`: request and list-query schemas, byte-size checks, and Markdown image validation.
- `backend/src/services/questions.js`: list/detail queries and transactional create/edit/duplicate/status operations.

The assignment service adds `q.archived_at IS NULL` when selecting questions for a new attempt. Existing attempts load by `attempt_questions` without the active filter.

## Frontend Structure

The current application gains explicit candidate/admin entry modes. Admin login requires only email and password; candidate login keeps the assessment ID. A successful login routes by returned role rather than allowing the browser to choose authorization.

New UI units are:

- `AdminQuestionPage`: list, search, filters, selection, and mutation coordination.
- `QuestionEditor`: controlled fields, language and limit controls, ordered testcase editor, validation, and save actions.
- `MarkdownPreview`: reusable allowlisted renderer used by both admin preview and `AttemptPage`.
- API functions for list, detail, create, replace, duplicate, and lifecycle status.

The question list remains useful on a narrow screen, while editing is optimized for desktop. Search input is debounced. Mutations disable their triggering controls, show field/domain errors, and refresh only the affected detail/list data.

The candidate view renders Markdown but otherwise keeps the established editor and judging flow unchanged.

## Data Flow

1. The admin signs in and is routed to the question bank from the authenticated role.
2. The list endpoint returns lightweight searchable summaries.
3. Selecting a question loads its admin-only full detail.
4. Create/edit validation runs in the browser and again on the server.
5. The server transaction persists question and testcase changes atomically.
6. The response replaces the affected item in the UI without exposing admin data to candidate routes.
7. When a candidate starts an attempt, archived questions are excluded from new random assignment.
8. The candidate receives raw Markdown plus sample cases only and renders it through the shared safe renderer.

## Testing

### Database and backend

- Migration idempotency and archive-field/index presence.
- Authorization for every question-bank endpoint.
- Create validation for limits, unique languages, testcase count, sample/hidden composition, byte limits, and image URL schemes.
- Paginated list search and status/language filters.
- Proof that list responses omit testcase contents.
- Admin detail returns ordered sample and hidden cases.
- Atomic edit replaces testcases and rolls back on invalid input.
- Content edits are rejected after a linked assessment starts.
- Duplication creates an unattached active copy with independent testcase rows.
- Archive/restore behavior and live-assessment protection.
- New assignment excludes archived questions; existing attempts still load them.
- Candidate responses never expose hidden testcase data.

### Frontend

- Role-based login opens the admin question bank or candidate workspace correctly.
- List search and filters call the correct API contract.
- Create/edit forms validate and serialize all fields and ordered cases.
- Testcases can be added, removed, and reordered without mixing input/output pairs.
- Markdown preview renders supported content and HTTPS images.
- Raw HTML and unsafe image URLs are not rendered.
- Locked questions disable editing and offer duplication.
- Archive/restore confirmations and API error states remain recoverable.
- Candidate `AttemptPage` renders the shared Markdown output without exposing hidden data.

## Success Criteria

- An authenticated admin can create, list, search, filter, inspect, edit, duplicate, archive, and restore questions through the UI.
- Every saved question has supported limits, at least one sample case, and at least one hidden case.
- Problem statements support safe Markdown and public HTTPS images without file storage.
- Question content used by a started assessment cannot be mutated.
- Archived questions are excluded from new assignments without breaking existing attempts or history.
- Candidate APIs never expose hidden testcases or admin-only fields.
- Large authoring payloads are accepted only after admin authentication; public request limits stay unchanged.
- The implementation remains stateless at the API layer and compatible with later horizontal scaling.
- All existing and new automated tests pass, and the frontend production build succeeds.
