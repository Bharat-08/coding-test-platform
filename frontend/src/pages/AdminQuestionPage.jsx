import React, { useCallback, useEffect, useState } from "react";

import { getAdminQuestion, listAdminQuestions } from "../api.js";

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
    setDetailLoading(true);
    setDetailError(null);
    try {
      setSelected(await getAdminQuestion(questionId));
    } catch (caught) {
      setDetailError(caught.message);
    } finally {
      setDetailLoading(false);
    }
  }, []);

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
          <button className="primary-button admin-new-button" onClick={() => setSelected({ mode: "new" })} type="button">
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
            {!error && loading && <p className="admin-feedback" role="status">Loading questions…</p>}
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
            {detailLoading && <p className="admin-feedback" role="status">Loading question…</p>}
            {!detailLoading && selected?.mode === "new" && (
              <div className="detail-placeholder"><h2>New question</h2><p>The question editor opens here.</p></div>
            )}
            {!detailLoading && selected?.id && (
              <div className="detail-placeholder">
                <p className="eyebrow">Question detail</p>
                <h2>{selected.title}</h2>
                <p>{selected.testCases.length} testcases · {selected.supportedLanguages.map(languageLabel).join(" and ")}</p>
              </div>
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
