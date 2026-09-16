import React, { useState } from "react";

import { getAttempt, login, startAssessment } from "./api.js";
import AdminQuestionPage from "./pages/AdminQuestionPage.jsx";
import AttemptPage from "./pages/AttemptPage.jsx";

const DEMO_ASSESSMENT_ID =
  import.meta.env.VITE_DEMO_ASSESSMENT_ID ?? "00000000-0000-4000-8000-000000000010";
const SHOW_DEMO_CREDENTIALS = import.meta.env.DEV || import.meta.env.MODE === "test";

export default function App() {
  const [mode, setMode] = useState("candidate");
  const [credentials, setCredentials] = useState({
    email: SHOW_DEMO_CREDENTIALS ? "candidate@example.com" : "",
    password: SHOW_DEMO_CREDENTIALS ? "password123" : "",
    assessmentId: DEMO_ASSESSMENT_ID
  });
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  async function signIn(event) {
    event.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const user = await login({
        email: credentials.email,
        password: credentials.password
      });
      if (mode === "admin") {
        if (user.role !== "ADMIN") {
          throw new Error("Sign in with an administrator account to manage questions.");
        }
        setSession({ kind: "admin", user });
        return;
      }
      if (user.role !== "CANDIDATE") {
        throw new Error("Sign in with a candidate account to take this assessment.");
      }

      const storageKey = `coderound-attempt:${credentials.assessmentId}`;
      const savedAttemptId = readStoredAttempt(storageKey);
      let attempt;
      if (savedAttemptId) {
        try {
          attempt = await getAttempt(savedAttemptId);
        } catch {
          removeStoredAttempt(storageKey);
        }
      }
      attempt ??= await startAssessment(credentials.assessmentId);
      storeAttempt(storageKey, attempt.id);
      setSession({ kind: "candidate", user, attempt });
    } catch (caught) {
      setError(caught.message);
    } finally {
      setLoading(false);
    }
  }

  if (session) {
    return session.kind === "admin"
      ? <AdminQuestionPage adminName={session.user.name} />
      : <AttemptPage attempt={session.attempt} candidateName={session.user.name} />;
  }

  return (
    <main className="login-page">
      <section className="login-story">
        <a className="brand" href="/" aria-label="CodeRound home">
          <span className="brand-mark">CR</span>
          <span>CodeRound</span>
        </a>
        <div className="story-copy">
          <p className="eyebrow">{mode === "admin" ? "Admin workspace" : "Candidate workspace"}</p>
          <h1>{mode === "admin" ? <>Build better rounds.<br />Question by question.</> : <>Show how you think.<br />We’ll handle the rest.</>}</h1>
          <p>{mode === "admin" ? "Create, review, and safely manage the coding questions used by your hiring team." : "A focused coding environment with transparent constraints, asynchronous judging, and no distractions."}</p>
        </div>
        <div className="system-line"><span /> Judge systems operational</div>
      </section>

      <section className="login-panel">
        <form className="login-card" onSubmit={signIn}>
          <div className="login-modes" aria-label="Sign-in mode">
            <button aria-pressed={mode === "candidate"} onClick={() => changeMode("candidate")} type="button">Candidate</button>
            <button aria-pressed={mode === "admin"} onClick={() => changeMode("admin")} type="button">Admin</button>
          </div>
          <div>
            <p className="eyebrow">Secure access</p>
            <h2>{mode === "admin" ? "Manage question bank" : "Enter your coding round"}</h2>
            <p>{mode === "admin" ? "Use your administrator credentials." : "Use the candidate credentials supplied by the hiring team."}</p>
          </div>

          <label>
            <span>Email</span>
            <input
              autoComplete="email"
              onChange={(event) => setCredentials({ ...credentials, email: event.target.value })}
              required
              type="email"
              value={credentials.email}
            />
          </label>
          <label>
            <span>Password</span>
            <input
              autoComplete="current-password"
              onChange={(event) => setCredentials({ ...credentials, password: event.target.value })}
              required
              type="password"
              value={credentials.password}
            />
          </label>
          {mode === "candidate" && (
            <label>
              <span>Assessment ID</span>
              <input
                aria-label="Assessment ID"
                onChange={(event) => setCredentials({ ...credentials, assessmentId: event.target.value })}
                required
                type="text"
                value={credentials.assessmentId}
              />
            </label>
          )}

          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" disabled={loading} type="submit">
            {loading ? "Opening workspace…" : mode === "admin" ? "Open question bank" : "Start coding"}
          </button>
          {SHOW_DEMO_CREDENTIALS && (
            <p className="demo-note">Demo: candidate@example.com / password123</p>
          )}
        </form>
      </section>
    </main>
  );

  function changeMode(nextMode) {
    setMode(nextMode);
    setError(null);
  }
}

function readStoredAttempt(key) {
  try {
    return typeof window.localStorage?.getItem === "function"
      ? window.localStorage.getItem(key)
      : null;
  } catch {
    return null;
  }
}

function storeAttempt(key, attemptId) {
  try {
    window.localStorage?.setItem?.(key, attemptId);
  } catch {
    // The backend remains the source of truth when browser storage is unavailable.
  }
}

function removeStoredAttempt(key) {
  try {
    window.localStorage?.removeItem?.(key);
  } catch {
    // Nothing to clear when browser storage is unavailable.
  }
}
