// Run inside the API container from /app; see docs/deployment/docker.md.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { query, closePool } from '/app/backend/src/db.js';

const base = 'http://web';
const email = `smoke-${randomUUID()}@example.com`;
let cookie;
async function request(route, body, headers = {}) {
  const response = await fetch(`${base}/api${route}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await response.json();
  return { response, data };
}

try {
  // Use a new test account so existing candidates and attempts are untouched.
  await query(`INSERT INTO users (id,email,name,password_hash,role)
    SELECT $1,$2,'Local smoke test',password_hash,'CANDIDATE'
    FROM users WHERE email='candidate@example.com'`, [randomUUID(), email]);
  const login = await request('/auth/login', { email, password: 'password123' });
  assert.equal(login.response.status, 200);
  cookie = login.response.headers.get('set-cookie').split(';')[0];
  const started = await request('/assessments/00000000-0000-4000-8000-000000000010/start', {});
  assert.equal(started.response.status, 201, JSON.stringify(started.data));
  const attempt = started.data.attempt;
  const question = attempt.questions[0];
  assert.equal(question.title, 'Double a Number');
  console.log('PASS candidate login, assessment start and question assignment');
  const cases = [
    ['Python accepted', 'python', 'print(int(input())*2)', 'ACCEPTED'],
    ['C++ accepted', 'cpp', '#include <iostream>\nint main(){long long n;std::cin>>n;std::cout<<n*2<<"\\n";}', 'ACCEPTED'],
    ['Wrong answer', 'python', 'print(0)', 'WRONG_ANSWER'],
    ['Compilation error', 'cpp', 'this is not C++', 'COMPILATION_ERROR'],
    ['Time limit', 'python', 'while True: pass', 'TIME_LIMIT_EXCEEDED'],
    ['Memory limit', 'python', 'x=bytearray(512*1024*1024)', 'MEMORY_LIMIT_EXCEEDED']
  ];
  const route = `/attempts/${attempt.id}/questions/${question.id}/submissions`;
  for (const [index, [label, language, sourceCode, expected]] of cases.entries()) {
    if (index) await new Promise(resolve => setTimeout(resolve, 5100));
    const key = randomUUID();
    const body = { language, sourceCode };
    const submitted = await request(route, body, { 'Idempotency-Key': key });
    assert.equal(submitted.response.status, 202, JSON.stringify(submitted.data));
    const id = submitted.data.submission.id;
    const repeated = await request(route, body, { 'Idempotency-Key': key });
    assert.equal(repeated.response.status, 202);
    assert.equal(repeated.data.submission.id, id);
    const blocked = await request(route, body, { 'Idempotency-Key': randomUUID() });
    assert.ok([409, 429].includes(blocked.response.status), JSON.stringify(blocked.data));
    let final;
    for (let poll = 0; poll < 120; poll++) {
      const result = await request(`/submissions/${id}`);
      assert.equal(result.response.status, 200);
      final = result.data.submission;
      if (!['QUEUED','RUNNING'].includes(final.status)) break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.equal(final.verdict, expected, JSON.stringify(final));
    // Candidate responses deliberately omit hidden-test counts; verify storage.
    const stored = (await query('SELECT passed_tests,total_tests FROM submissions WHERE id=$1', [id])).rows[0];
    if (expected === 'ACCEPTED') assert.equal(stored.passed_tests, 3);
    assert.equal(stored.total_tests, 3);
    console.log(`PASS ${label}: ${final.verdict} (${stored.passed_tests}/${stored.total_tests}), idempotent replay and rapid-submit rejection`);
  }
  const anonymous = await fetch(`${base}/api/attempts/${attempt.id}`);
  assert.equal(anonymous.status, 401);
  const admin = await request('/auth/login', { email: 'admin@example.com', password: 'password123' });
  assert.equal(admin.response.status, 200);
  cookie = admin.response.headers.get('set-cookie').split(';')[0];
  const questions = await request('/admin/questions');
  assert.equal(questions.response.status, 200);
  console.log('PASS unauthenticated access rejected, admin login and question listing');
  console.log(`Test account retained for traceability: ${email}`);
} finally {
  await closePool();
}
