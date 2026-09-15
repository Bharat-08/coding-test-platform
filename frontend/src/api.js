const JSON_HEADERS = { "Content-Type": "application/json" };

export class ApiError extends Error {
  constructor(message, { code, status, retryAfterSeconds } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export async function login({ email, password }) {
  const body = await request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password })
  });
  return body.user;
}

export async function startAssessment(assessmentId) {
  const body = await request(`/api/assessments/${assessmentId}/start`, {
    method: "POST"
  });
  return body.attempt;
}

export async function getAttempt(attemptId) {
  const body = await request(`/api/attempts/${attemptId}`);
  return body.attempt;
}

export async function createSubmission({
  attemptId,
  questionId,
  language,
  sourceCode,
  idempotencyKey
}) {
  const body = await request(
    `/api/attempts/${attemptId}/questions/${questionId}/submissions`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ language, sourceCode })
    }
  );
  return body.submission;
}

export async function getSubmission(submissionId) {
  const body = await request(`/api/submissions/${submissionId}`);
  return body.submission;
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    credentials: "include",
    ...options,
    headers: {
      ...JSON_HEADERS,
      ...options.headers
    }
  });
  const body = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new ApiError(readableError(body.code), {
      code: body.code,
      status: response.status,
      retryAfterSeconds: body.retryAfterSeconds
    });
  }

  return body;
}

function readableError(code) {
  const messages = {
    ASSESSMENT_EXPIRED: "This assessment has ended.",
    ASSESSMENT_NOT_ACTIVE: "This assessment is not currently active.",
    ATTEMPT_LIMIT_REACHED: "You have reached the submission limit for this question.",
    INVALID_CREDENTIALS: "The email or password is incorrect.",
    QUEUE_UNAVAILABLE: "The judge is temporarily unavailable. Please try again.",
    SUBMISSION_COOLDOWN: "Please wait a moment before submitting again.",
    SUBMISSION_IN_PROGRESS: "A submission for this question is already running.",
    UNAUTHENTICATED: "Your session has expired. Please sign in again."
  };
  return messages[code] ?? "Something went wrong. Please try again.";
}
