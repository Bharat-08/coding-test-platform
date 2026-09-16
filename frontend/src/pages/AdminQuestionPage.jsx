import React, { useCallback, useEffect, useRef, useState } from "react";

import {
  createAdminQuestion,
  duplicateAdminQuestion,
  getAdminQuestion,
  listAdminQuestions,
  replaceAdminQuestion,
  setAdminQuestionArchived
} from "../api.js";
import QuestionEditor from "../components/QuestionEditor.jsx";

const EMPTY_PAGINATION = {
  page: 1,
  pageSize: 20,
  totalItems: 0,
  totalPages: 0
};

export default function AdminQuestionPage({ adminName }) {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("active");
  const [language, setLanguage] = useState("");
  const [page, setPage] = useState(1);
  const [questions, setQuestions] = useState([]);
  const [pagination, setPagination] = useState(EMPTY_PAGINATION);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [mutationError, setMutationError] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const detailRequestId = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);

    listAdminQuestions({ search, status, language, page, pageSize: 20 })
      .then((result) => {
        if (!current) return;
        setQuestions(result.questions);
        setPagination(result.pagination);
      })
      .catch((caught) => {
        if (current) setError(caught.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });

    return () => {
      current = false;
    };
  }, [language, page, reloadKey, search, status]);

  const selectQuestion = useCallback(async (questionId) => {
    const requestId = ++detailRequestId.current;
    setDetailLoading(true);
    setDetailError(null);
    setNotice(null);
    setMutationError(null);
    setConfirmation(null);
    try {
      const question = await getAdminQuestion(questionId);
      if (requestId === detailRequestId.current) setSelected(question);
    } catch (caught) {
      if (requestId === detailRequestId.current) setDetailError(caught.message);
    } finally {
      if (requestId === detailRequestId.current) setDetailLoading(false);
    }
  }, []);

  async function saveQuestion(payload) {
    setMutationError(null);
    const saved = selected?.id
      ? await replaceAdminQuestion(selected.id, payload)
      : await createAdminQuestion(payload);
    setSelected(saved);
    setNotice(selected?.id ? "Question updated." : "Question created.");
    setReloadKey((value) => value + 1);
  }

  async function duplicateSelected() {
    if (!selected?.id || actionBusy) return;
    setActionBusy(true);
    setMutationError(null);
    try {
      const duplicate = await duplicateAdminQuestion(selected.id);
      setSelected(duplicate);
      setNotice("Question duplicated.");
      setReloadKey((value) => value + 1);
    } catch (error) {
      setMutationError(error.message);
    } finally {
      setActionBusy(false);
    }
  }

  async function changeArchivedState() {
    if (!selected?.id || !confirmation || actionBusy) return;
    const archived = confirmation === "archive";
    setActionBusy(true);
    setMutationError(null);
    try {
      const updated = await setAdminQuestionArchived(selected.id, archived);
      setSelected(updated);
      setNotice(archived ? "Question archived." : "Question restored.");
      setConfirmation(null);
      setReloadKey((value) => value + 1);
    } catch (error) {
      setMutationError(error.message);
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <a className="brand brand--compact" href="/" aria-label="CodeRound home">
          <span className="brand-mark">CR</span>
          <span>CodeRound</span>
        </a>
        <div>
          <span>Administrator</span>
          <strong>{adminName}</strong>
        </div>
      </header>

      <main className="admin-main">
        <section className="admin-title-row">
          <div>
            <p className="eyebrow">Authoring</p>
            <h1>Question bank</h1>
            <p>Manage reusable questions without changing historical assessments.</p>
          </div>
          <button className="primary-button admin-new-button" onClick={() => { detailRequestId.current += 1; setDetailLoading(false); setSelected({ mode: "new" }); setNotice(null); setMutationError(null); setConfirmation(null); }} type="button">
            New question
          </button>
        </section>

        <section className="question-bank-layout">
          <div className="question-list-panel">
            <div className="question-filters">
              <label className="search-field">
                <span>Search questions</span>
                <input
                  aria-label="Search questions"
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Search by title"
                  type="search"
                  value={searchInput}
                />
              </label>
              <label>
                <span>Status</span>
                <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                  <option value="all">All</option>
                </select>
              </label>
              <label>
                <span>Language</span>
                <select value={language} onChange={(event) => { setLanguage(event.target.value); setPage(1); }}>
                  <option value="">Any</option>
                  <option value="python">Python</option>
                  <option value="cpp">C++</option>
                </select>
              </label>
            </div>

            {error && (
              <div className="admin-feedback" role="alert">
                <p>{error}</p>
                <button onClick={() => setReloadKey((value) => value + 1)} type="button">Try again</button>
              </div>
            )}
            {!error && loading && <p aria-live="polite" className="admin-feedback">Loading questions…</p>}
            {!error && !loading && questions.length === 0 && (
              <p className="admin-feedback">No questions match these filters.</p>
            )}
            {!error && questions.length > 0 && (
              <div className="question-cards">
                {questions.map((question) => (
                  <article className="question-card" key={question.id}>
                    <div className="question-card-heading">
                      <div>
                        <span className={`status-badge status-badge--${question.status.toLowerCase()}`}>{question.status}</span>
                        {question.locked && <span className="status-badge">LOCKED</span>}
                      </div>
                      <span>{question.supportedLanguages.map(languageLabel).join(" · ")}</span>
                    </div>
                    <h2>{question.title}</h2>
                    <p>{question.sampleTestCount} sample · {question.hiddenTestCount} hidden</p>
                    <div className="question-card-footer">
                      <span>{question.timeLimitMs} ms · {question.memoryLimitMb} MB</span>
                      <button aria-label={`Open ${question.title}`} onClick={() => selectQuestion(question.id)} type="button">Open</button>
                    </div>
                  </article>
                ))}
              </div>
            )}

            <nav className="pagination" aria-label="Question pages">
              <button disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} type="button">Previous page</button>
              <span>Page {pagination.page} of {Math.max(1, pagination.totalPages)}</span>
              <button disabled={page >= pagination.totalPages || loading} onClick={() => setPage((value) => value + 1)} type="button">Next page</button>
            </nav>
          </div>

          <aside className="question-detail-panel">
            {detailError && <p className="admin-feedback" role="alert">{detailError}</p>}
            {detailLoading && <p aria-live="polite" className="admin-feedback">Loading question…</p>}
            {notice && <p className="mutation-notice" role="status">{notice}</p>}
            {mutationError && <p className="form-error mutation-error" role="alert">{mutationError}</p>}
            {!detailLoading && (selected?.mode === "new" || selected?.id) && (
              <>
                {selected?.id && (
                  <div className="lifecycle-actions">
                    <button disabled={actionBusy} onClick={duplicateSelected} type="button">Duplicate question</button>
                    <button disabled={actionBusy} onClick={() => setConfirmation(selected.status === "ARCHIVED" ? "restore" : "archive")} type="button">
                      {selected.status === "ARCHIVED" ? "Restore question" : "Archive question"}
                    </button>
                  </div>
                )}
                {confirmation && (
                  <div className="confirmation-panel">
                    <p>{confirmation === "archive" ? "Archive this question? It will be excluded from future assignments." : "Restore this question to the active assignment pool?"}</p>
                    <button disabled={actionBusy} onClick={changeArchivedState} type="button">Confirm {confirmation}</button>
                    <button disabled={actionBusy} onClick={() => setConfirmation(null)} type="button">Cancel</button>
                  </div>
                )}
                <QuestionEditor
                  key={selected?.id ?? "new"}
                  locked={Boolean(selected?.locked)}
                  onCancel={() => setSelected(null)}
                  onSave={saveQuestion}
                  question={selected?.id ? selected : null}
                />
              </>
            )}
            {!detailLoading && !selected && !detailError && (
              <div className="detail-placeholder"><h2>Select a question</h2><p>Open a question to review or edit its full content.</p></div>
            )}
          </aside>
        </section>
      </main>
    </div>
  );
}

function languageLabel(language) {
  return language === "cpp" ? "C++" : "Python";
}
