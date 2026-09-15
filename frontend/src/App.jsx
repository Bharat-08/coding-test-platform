import React, { useState } from "react";

import { getAttempt, login, startAssessment } from "./api.js";
import AttemptPage from "./pages/AttemptPage.jsx";

const DEMO_ASSESSMENT_ID =
  import.meta.env.VITE_DEMO_ASSESSMENT_ID ?? "00000000-0000-4000-8000-000000000010";
const SHOW_DEMO_CREDENTIALS = import.meta.env.DEV || import.meta.env.MODE === "test";

export default function App() {
  const [credentials, setCredentials] = useState({
    email: SHOW_DEMO_CREDENTIALS ? "candidate@example.com" : "",
    password: SHOW_DEMO_CREDENTIALS ? "password123" : "",
    assessmentId: DEMO_ASSESSMENT_ID
  });
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  async function beginAssessment(event) {
    event.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const user = await login(credentials);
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
      setSession({ user, attempt });
    } catch (caught) {
      setError(caught.message);
    } finally {
      setLoading(false);
    }
  }

  if (session) {
    return <AttemptPage attempt={session.attempt} candidateName={session.user.name} />;
  }

  return (
    <main className="login-page">
      <section className="login-story">
        <a className="brand" href="/" aria-label="CodeRound home">
          <span className="brand-mark">CR</span>
          <span>CodeRound</span>
        </a>
        <div className="story-copy">
          <p className="eyebrow">Candidate workspace</p>
          <h1>Show how you think.<br />We’ll handle the rest.</h1>
          <p>A focused coding environment with transparent constraints, asynchronous judging, and no distractions.</p>
        </div>
        <div className="system-line"><span /> Judge systems operational</div>
      </section>

      <section className="login-panel">
        <form className="login-card" onSubmit={beginAssessment}>
          <div>
            <p className="eyebrow">Secure access</p>
            <h2>Enter your coding round</h2>
            <p>Use the candidate credentials supplied by the hiring team.</p>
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
          <label>
            <span>Assessment ID</span>
            <input
              onChange={(event) => setCredentials({ ...credentials, assessmentId: event.target.value })}
              required
              type="text"
              value={credentials.assessmentId}
            />
          </label>

          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" disabled={loading} type="submit">
            {loading ? "Opening workspace…" : "Start coding"}
          </button>
          {SHOW_DEMO_CREDENTIALS && (
            <p className="demo-note">Demo: candidate@example.com / password123</p>
          )}
        </form>
      </section>
    </main>
  );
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
