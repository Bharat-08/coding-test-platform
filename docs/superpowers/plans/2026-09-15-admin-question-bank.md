# Admin Question Bank Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an admin-only question bank with safe Markdown/image authoring, complete question lifecycle operations, testcase protection, and candidate rendering.

**Architecture:** Extend the existing Express/PostgreSQL application with an ordered lifecycle migration, a focused validation module, and a transactional question service exposed through the admin router. Add a React admin workspace and one allowlisted Markdown renderer shared by admin preview and the candidate attempt page; keep assessment management outside this slice.

**Tech Stack:** Node.js 22+, JavaScript ES modules, Express 5, PostgreSQL, `pg`, Zod 4, React 19, `react-markdown`, Vite, Vitest, Supertest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-09-15-admin-question-bank-design.md`

## Global Constraints

- Questions support create, list, inspect, edit, duplicate, archive, and restore; permanent deletion is excluded.
- Question content becomes immutable after any linked assessment reaches `starts_at`.
- Archive/restore is rejected while a linked assessment is currently active.
- Archived questions are excluded from new assignment but remain readable through existing attempts.
- Descriptions are Markdown; raw HTML is disabled and image sources must use absolute HTTPS URLs.
- Every question has 2–50 testcases, including at least one sample and one hidden testcase.
- Candidate APIs never expose hidden testcase content, hidden counts, or admin lifecycle metadata.
- Only authenticated admins receive the 8 MiB authoring parser; public routes retain the 70 KiB JSON limit.
- No image upload, draft, custom checker, custom starter code, assessment editor, monitoring, or result ranking is added.
- API processes remain stateless and all mutations use PostgreSQL transactions.

---

## Planned File Structure

```text
database/
├── migrate.js                                      ordered migration runner
└── migrations/002_question_lifecycle.sql           archive columns and indexes
backend/
├── src/
│   ├── app.js                                      parser order and admin mounting
│   ├── routes/admin.js                             question-bank HTTP endpoints
│   ├── services/assignments.js                     active-question pool filter
│   ├── services/questions.js                       transactional question operations
│   └── validation/questions.js                     payload/query/Markdown validation
└── test/
    ├── admin.test.js                               API and lifecycle contracts
    ├── attempts.test.js                            archived assignment regression
    └── database.test.js                            migration contract
frontend/src/
├── App.jsx                                         candidate/admin entry routing
├── AdminQuestionPage.test.jsx                      admin UI integration tests
├── MarkdownPreview.test.jsx                        safe rendering tests
├── api.js                                          question-bank API client
├── components/
│   ├── MarkdownPreview.jsx                         shared allowlisted renderer
│   └── QuestionEditor.jsx                          controlled authoring form
├── pages/
│   ├── AdminQuestionPage.jsx                       list/detail/action coordinator
│   └── AttemptPage.jsx                             shared Markdown candidate view
└── styles.css                                      responsive admin/editor styling
```

## Task 1: Add Ordered Migrations and Question Lifecycle State

**Files:**
- Create: `database/migrations/002_question_lifecycle.sql`
- Modify: `database/migrate.js`
- Modify: `backend/src/services/assignments.js`
- Modify: `backend/test/database.test.js`
- Modify: `backend/test/attempts.test.js`

**Interfaces:**
- Produces: `migrate()` applying every `database/migrations/*.sql` file in lexical order.
- Produces columns: `questions.archived_at`, `questions.archived_by`.
- Produces indexes: `questions_active_created_idx`, `questions_archived_created_idx`, `assessment_questions_question_idx`.
- Preserves: existing attempts can load archived assigned questions.
- Changes: new question selection requires `q.archived_at IS NULL`.

- [ ] **Step 1: Write failing migration and assignment tests**

Add a database assertion:

```javascript
const columns = await query(
  `SELECT column_name FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'questions'`
);
expect(columns.rows.map(({ column_name }) => column_name)).toEqual(
  expect.arrayContaining(["archived_at", "archived_by"])
);
```

Add an attempt test that archives one assessment question, requests a new attempt, and proves only the active question can be selected. Add a second assertion that an attempt assigned before archival can still load that question.

- [ ] **Step 2: Run the focused tests and verify failure**

Run: `npm test -- backend/test/database.test.js backend/test/attempts.test.js`

Expected: FAIL because archive columns do not exist and assignment does not filter them.

- [ ] **Step 3: Implement the ordered migration runner**

Replace the single-file read with deterministic discovery:

```javascript
const migrationDirectory = fileURLToPath(new URL("./migrations/", import.meta.url));
const filenames = (await readdir(migrationDirectory))
  .filter((filename) => filename.endsWith(".sql"))
  .sort();
for (const filename of filenames) {
  await query(await readFile(path.join(migrationDirectory, filename), "utf8"));
}
```

- [ ] **Step 4: Add lifecycle SQL and the assignment filter**

Create an idempotent migration containing:

```sql
ALTER TABLE questions ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS questions_active_created_idx
  ON questions (created_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS questions_archived_created_idx
  ON questions (created_at DESC) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS assessment_questions_question_idx
  ON assessment_questions (question_id);
```

Add `AND q.archived_at IS NULL` only to the new-assignment pool query, not to `loadAttempt()`.

- [ ] **Step 5: Run focused tests and commit**

Run: `npm test -- backend/test/database.test.js backend/test/attempts.test.js`

Expected: PASS.

```bash
git add database backend/src/services/assignments.js backend/test/database.test.js backend/test/attempts.test.js
git commit -m "feat: add question lifecycle persistence"
```

## Task 2: Create the Question Validation and Parser Boundary

**Files:**
- Create: `backend/src/validation/questions.js`
- Modify: `backend/src/app.js`
- Modify: `backend/src/routes/admin.js`
- Modify: `backend/test/admin.test.js`

**Interfaces:**
- Produces: `parseQuestionPayload(value)` returning `{ success, data|issues }`.
- Produces: `parseQuestionListQuery(value)` with normalized `search`, `status`, `language`, `page`, and `pageSize`.
- Produces: `parseQuestionId(value)` returning a UUID parse result.
- Produces: `validateMarkdownImages(description)` accepting only absolute HTTPS image URLs.
- Produces: authenticated admin parsing up to 8 MiB while public JSON remains capped at 70 KiB.

- [ ] **Step 1: Write failing validation tests through the API**

Cover duplicate languages, fewer than two cases, 51 cases, no sample, no hidden case, a 65,537-byte input, `http://`/`data:` image sources, a valid `https://` image, and an admin payload larger than 70 KiB. Retain the candidate-forbidden assertion.

Use this valid payload shape:

```javascript
{
  title: "Add two numbers",
  description: "## Task\n\n![diagram](https://images.example.test/add.png)",
  supportedLanguages: ["python", "cpp"],
  timeLimitMs: 2000,
  memoryLimitMb: 128,
  maxSubmissions: 20,
  testCases: [
    { input: "2 3\n", expectedOutput: "5\n", isSample: true },
    { input: "-1 4\n", expectedOutput: "3\n", isSample: false }
  ]
}
```

- [ ] **Step 2: Run the admin tests and verify failure**

Run: `npm test -- backend/test/admin.test.js`

Expected: FAIL on testcase composition, URL scheme, duplicate-language, or body-size expectations.

- [ ] **Step 3: Implement focused Zod schemas and byte checks**

Use `Buffer.byteLength(value, "utf8") <= 65_536` for testcase fields, `new Set(languages).size === languages.length`, and an object-level refinement for sample/hidden composition. Extract Markdown image destinations with a deterministic image-token matcher and validate each destination with `new URL()` plus `url.protocol === "https:"`; reject malformed image syntax rather than silently accepting an unsafe source.

Return validation issues as:

```javascript
{ path: issue.path.join("."), message: issue.message }
```

- [ ] **Step 4: Move admin JSON parsing behind authorization**

Mount the admin router before the public parser in `createApp()`. Inside `createAdminRouter()`, order middleware as:

```javascript
router.use(requireUser, requireRole("ADMIN"));
router.use(express.json({ limit: "8mb" }));
```

Then mount `express.json({ limit: "70kb" })` before auth/candidate/submission routers. Add centralized handling for JSON syntax errors and `entity.too.large`, returning `VALIDATION_ERROR` and `PAYLOAD_TOO_LARGE` without stack or SQL data.

- [ ] **Step 5: Run tests and commit**

Run: `npm test -- backend/test/admin.test.js backend/test/auth.test.js backend/test/submissions.test.js`

Expected: PASS.

```bash
git add backend/src/app.js backend/src/routes/admin.js backend/src/validation/questions.js backend/test/admin.test.js
git commit -m "feat: validate admin question payloads"
```

## Task 3: Implement Question List, Detail, and Creation Services

**Files:**
- Create: `backend/src/services/questions.js`
- Modify: `backend/src/routes/admin.js`
- Modify: `backend/test/admin.test.js`

**Interfaces:**
- Produces: `listQuestions(database, filters)` returning `{ questions, pagination }`.
- Produces: `getQuestion(database, questionId)` returning the full admin representation or `null`.
- Produces: `createQuestion(database, adminId, payload)` returning the full admin representation.
- Produces summary fields: `id`, `title`, `supportedLanguages`, limits, `status`, `locked`, `sampleTestCount`, `hiddenTestCount`, `createdAt`, `updatedAt`.
- Produces detail fields: summary fields plus `description`, ordered `testCases`, and optional `lockingAssessment`.

- [ ] **Step 1: Write failing API read/create tests**

Add tests for default active listing, case-insensitive title search, active/archived/all status, language filter, bounded pagination, list omission of testcase content, full ordered admin detail, unknown/invalid UUID 404s, and create returning the full representation.

Assert response structure:

```javascript
expect(response.body).toEqual({
  questions: expect.any(Array),
  pagination: { page: 1, pageSize: 20, totalItems: expect.any(Number), totalPages: expect.any(Number) }
});
expect(JSON.stringify(response.body.questions)).not.toContain("hidden-square-output");
```

- [ ] **Step 2: Run the admin tests and verify failure**

Run: `npm test -- backend/test/admin.test.js`

Expected: FAIL with missing GET routes and incomplete create response.

- [ ] **Step 3: Implement query mappers and list/detail reads**

Create private `toQuestionSummary(row)` and `toQuestionDetail(row, testCases)` mappers that convert snake_case database fields to camelCase HTTP fields. Use one grouped list query with conditional filters and `COUNT(*) OVER()`; do not join raw testcase rows into paginated results.

Compute lock state with:

```sql
EXISTS (
  SELECT 1 FROM assessment_questions aq
  JOIN assessments a ON a.id = aq.assessment_id
  WHERE aq.question_id = q.id AND a.starts_at <= NOW()
) AS locked
```

- [ ] **Step 4: Move transactional creation into the service**

Insert the question and ordered testcases in one `database.withTransaction()` call, then load the created detail through the same transaction client. Do not persist `adminId` during creation because the approved data model records only archive ownership.

- [ ] **Step 5: Wire GET and POST routes**

Expose:

```text
GET  /api/admin/questions
GET  /api/admin/questions/:questionId
POST /api/admin/questions
```

Return `QUESTION_NOT_FOUND` for invalid or missing IDs and the validation issue contract from Task 2.

- [ ] **Step 6: Run tests and commit**

Run: `npm test -- backend/test/admin.test.js`

Expected: PASS.

```bash
git add backend/src/routes/admin.js backend/src/services/questions.js backend/test/admin.test.js
git commit -m "feat: add question bank read APIs"
```

## Task 4: Implement Edit, Duplicate, Archive, and Restore

**Files:**
- Modify: `backend/src/services/questions.js`
- Modify: `backend/src/routes/admin.js`
- Modify: `backend/test/admin.test.js`

**Interfaces:**
- Produces: `replaceQuestion(database, questionId, payload)`.
- Produces: `duplicateQuestion(database, questionId)`.
- Produces: `setQuestionArchived(database, questionId, adminId, archived)`.
- Throws domain errors with codes `QUESTION_NOT_FOUND`, `QUESTION_LOCKED`, and `QUESTION_IN_ACTIVE_ASSESSMENT`.

- [ ] **Step 1: Write failing mutation tests**

Test atomic full replacement and testcase ordering, rollback after an invalid replacement, locking after `starts_at`, duplication of a locked question into an active unattached copy, archive/restore, and rejection while a linked assessment is active. Verify candidate users receive 403 for every mutation.

The edit success assertion must prove old cases were removed:

```javascript
expect(response.body.question.testCases).toEqual([
  { input: "7 8\n", expectedOutput: "15\n", isSample: true },
  { input: "100 -2\n", expectedOutput: "98\n", isSample: false }
]);
```

- [ ] **Step 2: Run the admin tests and verify failure**

Run: `npm test -- backend/test/admin.test.js`

Expected: FAIL with missing PUT, duplicate, and status endpoints.

- [ ] **Step 3: Implement transactional content replacement**

Inside a transaction, lock the question row using `SELECT ... FOR UPDATE`, query for any linked assessment with `starts_at <= NOW()`, and throw `QUESTION_LOCKED` before changing rows. Update content and `updated_at`, delete existing testcases, insert replacements in array order, and return the reloaded detail.

- [ ] **Step 4: Implement duplication and lifecycle status**

Duplicate from a locked source row plus ordered cases, append ` (Copy)` within 200 characters, and never copy assessment links or archive fields. For status changes, reject only when this query finds a row:

```sql
SELECT 1 FROM assessment_questions aq
JOIN assessments a ON a.id = aq.assessment_id
WHERE aq.question_id = $1 AND a.starts_at <= NOW() AND a.ends_at > NOW()
LIMIT 1
```

Archive sets `archived_at = NOW(), archived_by = $2`; restore clears both fields.

- [ ] **Step 5: Wire endpoints and domain errors**

Expose:

```text
PUT   /api/admin/questions/:questionId
POST  /api/admin/questions/:questionId/duplicate
PATCH /api/admin/questions/:questionId/status
```

Map domain errors to the 404/409 contracts in the specification.

- [ ] **Step 6: Run backend regression tests and commit**

Run: `npm test -- backend/test/admin.test.js backend/test/attempts.test.js backend/test/submissions.test.js`

Expected: PASS.

```bash
git add backend/src/routes/admin.js backend/src/services/questions.js backend/test/admin.test.js
git commit -m "feat: manage question lifecycle"
```

## Task 5: Add a Safe Shared Markdown Renderer

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Create: `frontend/src/components/MarkdownPreview.jsx`
- Create: `frontend/src/MarkdownPreview.test.jsx`
- Modify: `frontend/src/pages/AttemptPage.jsx`
- Modify: `frontend/src/AttemptPage.test.jsx`
- Modify: `frontend/src/styles.css`

**Interfaces:**
- Produces: `<MarkdownPreview markdown={string} className={string?} />`.
- Allows headings, paragraphs, emphasis, lists, links, code, preformatted blocks, and HTTPS images.
- Drops raw HTML and unsafe link/image schemes.
- Supplies `loading="lazy"` and `referrerPolicy="no-referrer"` to images.

- [ ] **Step 1: Install the rendering dependency**

Run: `npm install react-markdown`

Expected: `react-markdown` is recorded in package manifests.

- [ ] **Step 2: Write failing renderer and candidate integration tests**

Assert Markdown headings and fenced code render, an HTTPS image has the correct alt/src/loading/referrer policy, raw `<script>` does not create an element, and `javascript:` or `data:` URLs do not survive as usable attributes. Change the candidate fixture description to Markdown and assert `AttemptPage` renders its heading/image rather than literal syntax.

- [ ] **Step 3: Run focused frontend tests and verify failure**

Run: `npm test -- frontend/src/MarkdownPreview.test.jsx frontend/src/AttemptPage.test.jsx`

Expected: FAIL because the renderer does not exist and `AttemptPage` uses a plain paragraph.

- [ ] **Step 4: Implement the renderer and candidate integration**

Use `react-markdown` with `skipHtml`, an explicit `allowedElements` list, a URL transformer that returns only `https:` image destinations and safe `https:`, `http:`, or relative link destinations, and custom components:

```jsx
img: ({ node: _node, ...props }) => (
  <img {...props} loading="lazy" referrerPolicy="no-referrer" />
)
```

Replace `<p className="problem-description">` with `MarkdownPreview` while keeping all sample-case rendering unchanged.

- [ ] **Step 5: Add readable Markdown styles, run tests, and commit**

Run: `npm test -- frontend/src/MarkdownPreview.test.jsx frontend/src/AttemptPage.test.jsx`

Expected: PASS.

```bash
git add package.json package-lock.json frontend/src
git commit -m "feat: render safe problem markdown"
```

## Task 6: Add Admin Login Routing and the Question List

**Files:**
- Modify: `frontend/src/App.jsx`
- Modify: `frontend/src/api.js`
- Create: `frontend/src/pages/AdminQuestionPage.jsx`
- Create: `frontend/src/AdminQuestionPage.test.jsx`
- Modify: `frontend/src/AttemptPage.test.jsx`
- Modify: `frontend/src/styles.css`

**Interfaces:**
- Produces API functions `listAdminQuestions(filters)`, `getAdminQuestion(id)`, `createAdminQuestion(payload)`, `replaceAdminQuestion(id, payload)`, `duplicateAdminQuestion(id)`, and `setAdminQuestionArchived(id, archived)`.
- Produces: `<AdminQuestionPage adminName={string} />`.
- Changes login state to include `mode: "candidate" | "admin"`; successful server role controls the destination.

- [ ] **Step 1: Write failing role-routing and list tests**

Test admin mode omits assessment ID, an admin login opens “Question bank,” a candidate role cannot enter the admin page, initial list loading, debounced title search, status/language filters, pagination, empty state, and recoverable load errors.

Mock API surface:

```javascript
const api = vi.hoisted(() => ({
  login: vi.fn(),
  listAdminQuestions: vi.fn(),
  getAdminQuestion: vi.fn()
}));
```

- [ ] **Step 2: Run the frontend tests and verify failure**

Run: `npm test -- frontend/src/AdminQuestionPage.test.jsx frontend/src/AttemptPage.test.jsx`

Expected: FAIL because admin mode, API functions, and page do not exist.

- [ ] **Step 3: Implement API methods and readable errors**

All methods call the existing credentialed `request()` helper. Add messages for `QUESTION_NOT_FOUND`, `QUESTION_LOCKED`, `QUESTION_IN_ACTIVE_ASSESSMENT`, `PAYLOAD_TOO_LARGE`, and `FORBIDDEN`.

- [ ] **Step 4: Implement server-role routing in App**

Add candidate/admin mode controls. Candidate submission retains assessment ID. Admin submission calls the same login endpoint without starting an assessment and renders `AdminQuestionPage` only when `user.role === "ADMIN"`. A mismatched role produces an explanatory error and no privileged UI.

- [ ] **Step 5: Implement the list shell**

Render search, status/language filters, summary cards, badges for lock/archive state, page controls, and a “New question” action. Load full detail only after selection. Keep async requests recoverable and ignore stale search results with an effect cleanup flag or request identity.

- [ ] **Step 6: Run tests and commit**

Run: `npm test -- frontend/src/AdminQuestionPage.test.jsx frontend/src/AttemptPage.test.jsx`

Expected: PASS.

```bash
git add frontend/src/App.jsx frontend/src/api.js frontend/src/pages/AdminQuestionPage.jsx frontend/src/AdminQuestionPage.test.jsx frontend/src/AttemptPage.test.jsx frontend/src/styles.css
git commit -m "feat: add admin question bank navigation"
```

## Task 7: Build the Complete Question Editor and Lifecycle Actions

**Files:**
- Create: `frontend/src/components/QuestionEditor.jsx`
- Modify: `frontend/src/pages/AdminQuestionPage.jsx`
- Modify: `frontend/src/AdminQuestionPage.test.jsx`
- Modify: `frontend/src/styles.css`

**Interfaces:**
- Produces: `<QuestionEditor question={object|null} locked={boolean} onSave={async function} onCancel={function} />`.
- Emits the exact backend payload: `title`, `description`, `supportedLanguages`, `timeLimitMs`, `memoryLimitMb`, `maxSubmissions`, and ordered `testCases`.
- Coordinates create, replace, duplicate, archive, and restore through Task 6 API methods.

- [ ] **Step 1: Write failing editor tests**

Test required fields, both testcase types, language toggles, numeric limits, add/remove/reorder without mixing pairs, Markdown preview, image insertion syntax, create payload, edit payload, locked controls, duplicate, archive, restore, double-submit prevention, field errors, and API error recovery.

Assert ordering after a move:

```javascript
expect(api.replaceAdminQuestion).toHaveBeenCalledWith(question.id, expect.objectContaining({
  testCases: [
    expect.objectContaining({ input: "hidden\n", isSample: false }),
    expect.objectContaining({ input: "sample\n", isSample: true })
  ]
}));
```

- [ ] **Step 2: Run the admin page tests and verify failure**

Run: `npm test -- frontend/src/AdminQuestionPage.test.jsx`

Expected: FAIL because authoring and lifecycle controls are absent.

- [ ] **Step 3: Implement controlled authoring state**

Use stable client-only IDs for testcase row keys, strip them when serializing, convert numeric input values to numbers, and validate sample/hidden composition before calling the API. New forms begin with one sample row and one hidden row.

- [ ] **Step 4: Implement Markdown preview and image insertion**

Place source and `MarkdownPreview` side by side on desktop and stacked on narrow screens. The insert-image action adds `![description](https://example.com/image.png)` at the textarea selection and returns focus to the description editor.

- [ ] **Step 5: Implement mutation coordination**

Disable save/action controls while their request is active. After create/replace/duplicate/status success, update the selected detail and refresh the current list query. Locked questions expose duplication but disable content fields. Archive/restore uses an explicit confirmation panel rather than permanent deletion language.

- [ ] **Step 6: Complete responsive styling and accessibility**

Associate every input with a visible label, use buttons for reordering, announce mutation results with `role="status"`, use `role="alert"` for errors, retain keyboard-visible focus, and keep the list usable below 720px.

- [ ] **Step 7: Run frontend tests and commit**

Run: `npm test -- frontend/src/AdminQuestionPage.test.jsx frontend/src/MarkdownPreview.test.jsx frontend/src/AttemptPage.test.jsx`

Expected: PASS.

```bash
git add frontend/src/components/QuestionEditor.jsx frontend/src/pages/AdminQuestionPage.jsx frontend/src/AdminQuestionPage.test.jsx frontend/src/styles.css
git commit -m "feat: add question authoring workspace"
```

## Task 8: Verify Security Boundaries and the Complete Vertical Slice

**Files:**
- Modify only files implicated by verification failures.

**Interfaces:**
- Verifies every success criterion in `docs/superpowers/specs/2026-09-15-admin-question-bank-design.md`.

- [ ] **Step 1: Run the full automated suite**

Run: `npm test`

Expected: all backend, worker, Docker integration, and frontend tests pass.

- [ ] **Step 2: Build the production frontend**

Run: `npm run build:frontend`

Expected: Vite completes without errors.

- [ ] **Step 3: Run database migration twice**

Run: `npm run db:migrate && npm run db:migrate`

Expected: both invocations complete, proving migration idempotency.

- [ ] **Step 4: Audit hidden-data and authorization coverage**

Run:

```bash
rg -n "expected_output|testCases|archived_at" backend/src
```

Confirm hidden testcase selection exists only in worker/admin paths, candidate mapping selects `is_sample = TRUE`, list mapping omits contents, and every `/api/admin` route runs after `requireUser` and `requireRole("ADMIN")`.

- [ ] **Step 5: Audit the worktree and diff**

Run: `git diff --check && git status --short`

Expected: no whitespace errors; unrelated `graphify-out/` remains untracked and excluded.

- [ ] **Step 6: Request independent code review**

Review database lifecycle correctness, SQL pagination, transaction races, body-parser ordering, Markdown URL security, candidate hidden-data boundaries, React async behavior, and spec coverage. Resolve findings one at a time with focused regression tests.

- [ ] **Step 7: Repeat final verification and commit review fixes**

Run: `npm test && npm run build:frontend && git diff --check`

Expected: all checks pass on the exact final tree.

```bash
git add database backend frontend package.json package-lock.json
git commit -m "fix: harden admin question authoring"
```
