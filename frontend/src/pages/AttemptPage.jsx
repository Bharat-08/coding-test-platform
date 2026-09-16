import Editor from "@monaco-editor/react";
import React, { useEffect, useMemo, useState } from "react";

import { createSubmission, getSubmission } from "../api.js";
import MarkdownPreview from "../components/MarkdownPreview.jsx";
import ResultPage from "./ResultPage.jsx";

const ACTIVE_STATUSES = new Set(["QUEUED", "RUNNING"]);
const STARTERS = {
  python: "# Read from standard input and print your answer\nvalue = int(input())\n",
  cpp: "#include <iostream>\n\nint main() {\n  // Read from std::cin and write to std::cout\n  return 0;\n}\n"
};

export default function AttemptPage({
  attempt,
  candidateName,
  pollIntervalMs = 1500
}) {
  const [selectedQuestionId, setSelectedQuestionId] = useState(attempt.questions[0]?.id);
  const [languages, setLanguages] = useState(() => initialLanguages(attempt.questions));
  const [drafts, setDrafts] = useState(() => initialDrafts(attempt.questions));
  const [submissions, setSubmissions] = useState(() => initialSubmissions(attempt.questions));
  const [submitting, setSubmitting] = useState({});
  const [errors, setErrors] = useState({});
  const [now, setNow] = useState(Date.now());

  const question = useMemo(
    () => attempt.questions.find(({ id }) => id === selectedQuestionId) ?? attempt.questions[0],
    [attempt.questions, selectedQuestionId]
  );
  const language = question
    ? languages[question.id] ?? question.supportedLanguages[0]
    : "";
  const source = question
    ? drafts[question.id]?.[language] ?? STARTERS[language] ?? ""
    : "";
  const submission = question ? submissions[question.id] ?? null : null;
  const creatingSubmission = question ? Boolean(submitting[question.id]) : false;
  const active = creatingSubmission || (submission && ACTIVE_STATUSES.has(submission.status));
  const remainingMs = Math.max(0, new Date(attempt.expiresAt).getTime() - now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!submission || !ACTIVE_STATUSES.has(submission.status)) return undefined;

    let cancelled = false;
    let timer;

    function schedulePoll() {
      timer = window.setTimeout(async () => {
        try {
          const next = await getSubmission(submission.id);
          if (cancelled) return;
          setSubmissions((current) => ({ ...current, [question.id]: next }));
          setErrors((current) => ({ ...current, [question.id]: null }));
        } catch (error) {
          if (!cancelled) {
            setErrors((current) => ({ ...current, [question.id]: error.message }));
            schedulePoll();
          }
        }
      }, pollIntervalMs);
    }

    schedulePoll();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pollIntervalMs, question?.id, submission]);

  if (!question) {
    return <main className="empty-state">No questions were assigned to this attempt.</main>;
  }

  function updateLanguage(nextLanguage) {
    setLanguages((current) => ({ ...current, [question.id]: nextLanguage }));
    setDrafts((current) => ({
      ...current,
      [question.id]: {
        ...current[question.id],
        [nextLanguage]: current[question.id]?.[nextLanguage] ?? STARTERS[nextLanguage] ?? ""
      }
    }));
  }

  function updateSource(nextSource = "") {
    setDrafts((current) => ({
      ...current,
      [question.id]: { ...current[question.id], [language]: nextSource }
    }));
  }

  async function submit() {
    if (active || remainingMs === 0 || !source.trim()) return;
    setSubmitting((current) => ({ ...current, [question.id]: true }));
    setErrors((current) => ({ ...current, [question.id]: null }));

    try {
      const next = await createSubmission({
        attemptId: attempt.id,
        questionId: question.id,
        language,
        sourceCode: source,
        idempotencyKey: crypto.randomUUID()
      });
      setSubmissions((current) => ({ ...current, [question.id]: next }));
    } catch (error) {
      setErrors((current) => ({ ...current, [question.id]: error.message }));
    } finally {
      setSubmitting((current) => ({ ...current, [question.id]: false }));
    }
  }

  return (
    <div className="workspace-shell">
      <header className="workspace-header">
        <a className="brand brand--compact" href="/" aria-label="CodeRound home">
          <span className="brand-mark">CR</span>
          <span>CodeRound</span>
        </a>
        <div className="timer" aria-label={`Time remaining ${formatDuration(remainingMs)}`}>
          <span>Time remaining</span>
          <strong>{formatDuration(remainingMs)}</strong>
        </div>
        <div className="candidate-chip">
          <span>{initials(candidateName)}</span>
          <strong>{candidateName}</strong>
        </div>
      </header>

      <main className="attempt-layout">
        <aside className="question-rail" aria-label="Questions">
          <div className="rail-heading">
            <p className="eyebrow">Assessment</p>
            <strong>{attempt.questions.length} questions</strong>
          </div>
          <nav>
            {attempt.questions.map((item, index) => {
              const itemSubmission = submissions[item.id];
              return (
                <button
                  aria-label={item.title}
                  aria-current={item.id === question.id ? "page" : undefined}
                  className={item.id === question.id ? "question-tab question-tab--active" : "question-tab"}
                  key={item.id}
                  onClick={() => setSelectedQuestionId(item.id)}
                  type="button"
                >
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <span>
                    <strong>{item.title}</strong>
                    <small>{itemSubmission ? label(itemSubmission.verdict ?? itemSubmission.status) : "Not attempted"}</small>
                  </span>
                </button>
              );
            })}
          </nav>
        </aside>

        <section className="problem-panel">
          <div className="problem-scroll">
            <p className="eyebrow">Problem</p>
            <h1>{question.title}</h1>
            <div className="limits">
              <span>{question.timeLimitMs} ms</span>
              <span>{question.memoryLimitMb} MB</span>
            </div>
            <MarkdownPreview
              className="problem-description"
              markdown={question.description}
            />

            <h2>Examples</h2>
            <div className="examples">
              {question.testCases.map((testCase, index) => (
                <article className="example-card" key={`${question.id}-${index}`}>
                  <span>Example {index + 1}</span>
                  <div className="example-grid">
                    <div><strong>Input</strong><pre>{testCase.input}</pre></div>
                    <div><strong>Output</strong><pre>{testCase.expectedOutput}</pre></div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="code-panel">
          <div className="editor-toolbar">
            <div>
              <p className="eyebrow">Solution</p>
              <strong>main.{language === "python" ? "py" : "cpp"}</strong>
            </div>
            <label>
              <span className="sr-only">Language</span>
              <select value={language} onChange={(event) => updateLanguage(event.target.value)}>
                {question.supportedLanguages.map((option) => (
                  <option key={option} value={option}>{languageLabel(option)}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="editor-frame">
            <Editor
              height="100%"
              language={language === "cpp" ? "cpp" : "python"}
              onChange={updateSource}
              options={{
                fontSize: 14,
                minimap: { enabled: false },
                padding: { top: 18 },
                scrollBeyondLastLine: false,
                ariaLabel: "Code editor"
              }}
              theme="vs-dark"
              value={source}
            />
          </div>
          <div className="submission-bar">
            <div>
              {errors[question.id] && <p className="form-error" role="alert">{errors[question.id]}</p>}
              {!errors[question.id] && <span>Hidden tests run in an isolated container.</span>}
            </div>
            <button
              className="primary-button primary-button--run"
              disabled={active || remainingMs === 0 || !source.trim()}
              onClick={submit}
              type="button"
            >
              {creatingSubmission
                ? "Submitting…"
                : active
                  ? "Submission active"
                  : remainingMs === 0
                    ? "Time expired"
                    : "Run submission"}
            </button>
          </div>
          <ResultPage submission={submission} />
        </section>
      </main>
    </div>
  );
}

function initialLanguages(questions) {
  return Object.fromEntries(questions.map((question) => [question.id, question.supportedLanguages[0]]));
}

function initialDrafts(questions) {
  return Object.fromEntries(
    questions.map((question) => {
      const language = question.supportedLanguages[0];
      return [question.id, { [language]: STARTERS[language] ?? "" }];
    })
  );
}

function initialSubmissions(questions) {
  return Object.fromEntries(
    questions
      .filter((question) => question.latestSubmission)
      .map((question) => [question.id, question.latestSubmission])
  );
}

function formatDuration(milliseconds) {
  const seconds = Math.ceil(milliseconds / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function initials(name = "Candidate") {
  return name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

function label(status) {
  return String(status).toLowerCase().split("_").map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");
}

function languageLabel(language) {
  return language === "cpp" ? "C++" : "Python";
}
