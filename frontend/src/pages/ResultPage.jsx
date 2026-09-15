import React from "react";

const ACTIVE_STATUSES = new Set(["QUEUED", "RUNNING"]);

export default function ResultPage({ submission }) {
  if (!submission) {
    return (
      <section className="result-card result-card--empty" aria-label="Submission result">
        <p className="eyebrow">Last submission</p>
        <h2>Ready when you are</h2>
        <p>Run your solution to see the judge result here.</p>
      </section>
    );
  }

  const status = submission.verdict ?? submission.status;
  const active = ACTIVE_STATUSES.has(submission.status);

  return (
    <section className={`result-card result-card--${tone(status)}`} aria-live="polite">
      <div className="result-heading">
        <div>
          <p className="eyebrow">Submission #{submission.attemptNumber ?? 1}</p>
          <h2>{label(status)}</h2>
        </div>
        <span className={`status-dot ${active ? "status-dot--active" : ""}`} aria-hidden="true" />
      </div>

      {active ? (
        <p>Your code is {submission.status === "QUEUED" ? "waiting for a worker" : "running against the test suite"}.</p>
      ) : (
        <div className="result-metrics">
          {submission.totalTests != null && (
            <span>{submission.passedTests ?? 0} / {submission.totalTests} tests</span>
          )}
          {submission.runtimeMs != null && <span>{submission.runtimeMs} ms</span>}
          {submission.memoryKb != null && <span>{submission.memoryKb} KB</span>}
        </div>
      )}

      {submission.message && <p className="result-message">{submission.message}</p>}
    </section>
  );
}

function label(status) {
  return String(status ?? "UNKNOWN")
    .toLowerCase()
    .split("_")
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

function tone(status) {
  if (status === "ACCEPTED") return "success";
  if (ACTIVE_STATUSES.has(status)) return "active";
  return "failure";
}
