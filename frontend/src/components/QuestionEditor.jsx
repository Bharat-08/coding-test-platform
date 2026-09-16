import React, { useRef, useState } from "react";

import MarkdownPreview from "./MarkdownPreview.jsx";

let nextTestCaseId = 1;

export default function QuestionEditor({ question, locked = false, onSave, onCancel }) {
  const [form, setForm] = useState(() => createInitialForm(question));
  const [errors, setErrors] = useState([]);
  const [saving, setSaving] = useState(false);
  const descriptionRef = useRef(null);
  const editing = Boolean(question?.id);

  async function submit(event) {
    event.preventDefault();
    if (saving || locked) return;

    const payload = serialize(form);
    const nextErrors = validate(payload);
    setErrors(nextErrors);
    if (nextErrors.length > 0) return;

    setSaving(true);
    try {
      await onSave(payload);
    } catch (error) {
      setErrors(
        error.issues?.length
          ? error.issues.map((issue) => `${issue.path}: ${issue.message}`)
          : [error.message]
      );
    } finally {
      setSaving(false);
    }
  }

  function setField(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function toggleLanguage(language) {
    setForm((current) => ({
      ...current,
      supportedLanguages: current.supportedLanguages.includes(language)
        ? current.supportedLanguages.filter((item) => item !== language)
        : [...current.supportedLanguages, language]
    }));
  }

  function updateTestCase(id, field, value) {
    setForm((current) => ({
      ...current,
      testCases: current.testCases.map((testCase) =>
        testCase.clientId === id ? { ...testCase, [field]: value } : testCase
      )
    }));
  }

  function addTestCase() {
    setForm((current) => ({
      ...current,
      testCases: [...current.testCases, createTestCase(false)]
    }));
  }

  function removeTestCase(id) {
    setForm((current) => ({
      ...current,
      testCases: current.testCases.filter((testCase) => testCase.clientId !== id)
    }));
  }

  function moveTestCase(index, offset) {
    setForm((current) => {
      const destination = index + offset;
      if (destination < 0 || destination >= current.testCases.length) return current;
      const testCases = [...current.testCases];
      [testCases[index], testCases[destination]] = [testCases[destination], testCases[index]];
      return { ...current, testCases };
    });
  }

  function insertImage() {
    const textarea = descriptionRef.current;
    const syntax = "![description](https://example.com/image.png)";
    const start = textarea?.selectionStart ?? form.description.length;
    const end = textarea?.selectionEnd ?? start;
    const next = `${form.description.slice(0, start)}${syntax}${form.description.slice(end)}`;
    setField("description", next);
    window.requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(start + 2, start + 13);
    });
  }

  return (
    <form className="question-editor" onSubmit={submit}>
      <div className="question-editor-heading">
        <div>
          <p className="eyebrow">{editing ? "Edit question" : "Create question"}</p>
          <h2>{editing ? question.title : "New question"}</h2>
        </div>
        {question?.status && (
          <span className={`status-badge status-badge--${question.status.toLowerCase()}`}>
            {question.status}
          </span>
        )}
      </div>

      {locked && (
        <div className="locked-note">
          <strong>Content locked</strong>
          <span>
            {question.lockingAssessment?.title
              ? `${question.lockingAssessment.title} has already started.`
              : "An assessment using this question has already started."}
          </span>
        </div>
      )}

      {errors.length > 0 && (
        <div className="editor-errors" role="alert">
          {errors.map((error) => <p key={error}>{error}</p>)}
        </div>
      )}

      <label className="editor-field">
        <span>Title</span>
        <input
          disabled={locked}
          maxLength={200}
          onChange={(event) => setField("title", event.target.value)}
          value={form.title}
        />
      </label>

      <fieldset className="language-options" disabled={locked}>
        <legend>Supported languages</legend>
        <label><input checked={form.supportedLanguages.includes("python")} onChange={() => toggleLanguage("python")} type="checkbox" /> Python</label>
        <label><input checked={form.supportedLanguages.includes("cpp")} onChange={() => toggleLanguage("cpp")} type="checkbox" /> C++</label>
      </fieldset>

      <div className="limit-grid">
        <label className="editor-field">
          <span>Time limit (ms)</span>
          <input disabled={locked} min="50" max="30000" onChange={(event) => setField("timeLimitMs", event.target.value)} type="number" value={form.timeLimitMs} />
        </label>
        <label className="editor-field">
          <span>Memory limit (MB)</span>
          <input disabled={locked} min="16" max="1024" onChange={(event) => setField("memoryLimitMb", event.target.value)} type="number" value={form.memoryLimitMb} />
        </label>
        <label className="editor-field">
          <span>Submission limit</span>
          <input disabled={locked} min="1" max="100" onChange={(event) => setField("maxSubmissions", event.target.value)} type="number" value={form.maxSubmissions} />
        </label>
      </div>

      <section className="statement-editor">
        <div className="statement-toolbar">
          <span>Problem statement</span>
          <button disabled={locked} onClick={insertImage} type="button">Insert image</button>
        </div>
        <div className="statement-grid">
          <label>
            <span className="sr-only">Problem statement</span>
            <textarea
              disabled={locked}
              maxLength={50000}
              onChange={(event) => setField("description", event.target.value)}
              ref={descriptionRef}
              value={form.description}
            />
          </label>
          <div className="statement-preview" aria-label="Problem preview">
            {form.description
              ? <MarkdownPreview markdown={form.description} />
              : <p>Markdown preview appears here.</p>}
          </div>
        </div>
      </section>

      <section className="testcase-section">
        <div className="testcase-title-row">
          <div><h3>Testcases</h3><p>Keep at least one sample and one hidden case.</p></div>
          <button disabled={locked || form.testCases.length >= 50} onClick={addTestCase} type="button">Add testcase</button>
        </div>
        <div className="testcase-list">
          {form.testCases.map((testCase, index) => {
            const kind = testCase.isSample ? "Sample" : "Hidden";
            const number = index + 1;
            return (
              <article className="testcase-row" key={testCase.clientId}>
                <div className="testcase-row-heading">
                  <strong>Testcase {number}</strong>
                  <div>
                    <label>
                      <span className="sr-only">Testcase {number} visibility</span>
                      <select disabled={locked} onChange={(event) => updateTestCase(testCase.clientId, "isSample", event.target.value === "sample")} value={testCase.isSample ? "sample" : "hidden"}>
                        <option value="sample">Sample</option>
                        <option value="hidden">Hidden</option>
                      </select>
                    </label>
                    <button aria-label={`Move testcase ${number} up`} disabled={locked || index === 0} onClick={() => moveTestCase(index, -1)} type="button">↑</button>
                    <button aria-label={`Move testcase ${number} down`} disabled={locked || index === form.testCases.length - 1} onClick={() => moveTestCase(index, 1)} type="button">↓</button>
                    <button aria-label={`Remove testcase ${number}`} disabled={locked || form.testCases.length <= 2} onClick={() => removeTestCase(testCase.clientId)} type="button">Remove</button>
                  </div>
                </div>
                <div className="testcase-fields">
                  <label><span>Input</span><textarea aria-label={`${kind} testcase ${number} input`} disabled={locked} onChange={(event) => updateTestCase(testCase.clientId, "input", event.target.value)} value={testCase.input} /></label>
                  <label><span>Expected output</span><textarea aria-label={`${kind} testcase ${number} expected output`} disabled={locked} onChange={(event) => updateTestCase(testCase.clientId, "expectedOutput", event.target.value)} value={testCase.expectedOutput} /></label>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <div className="editor-actions">
        <button className="secondary-button" disabled={saving} onClick={onCancel} type="button">Cancel</button>
        <button className="primary-button editor-save" disabled={locked || saving} type="submit">
          {saving ? "Saving…" : editing ? "Save changes" : "Save question"}
        </button>
      </div>
    </form>
  );
}

function createInitialForm(question) {
  return {
    title: question?.title ?? "",
    description: question?.description ?? "",
    supportedLanguages: question?.supportedLanguages ?? ["python", "cpp"],
    timeLimitMs: String(question?.timeLimitMs ?? 2000),
    memoryLimitMb: String(question?.memoryLimitMb ?? 128),
    maxSubmissions: String(question?.maxSubmissions ?? 20),
    testCases: question?.testCases?.map((testCase) => ({
      ...testCase,
      clientId: `testcase-${nextTestCaseId++}`
    })) ?? [createTestCase(true), createTestCase(false)]
  };
}

function createTestCase(isSample) {
  return {
    clientId: `testcase-${nextTestCaseId++}`,
    input: "",
    expectedOutput: "",
    isSample
  };
}

function serialize(form) {
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    supportedLanguages: form.supportedLanguages,
    timeLimitMs: Number(form.timeLimitMs),
    memoryLimitMb: Number(form.memoryLimitMb),
    maxSubmissions: Number(form.maxSubmissions),
    testCases: form.testCases.map(({ input, expectedOutput, isSample }) => ({
      input,
      expectedOutput,
      isSample
    }))
  };
}

function validate(payload) {
  const errors = [];
  if (!payload.title) errors.push("Title is required.");
  if (!payload.description) errors.push("Problem statement is required.");
  if (payload.description && !hasSafeMarkdownImages(payload.description)) {
    errors.push("Markdown images must use absolute HTTPS URLs.");
  }
  if (payload.supportedLanguages.length === 0) errors.push("Select at least one language.");
  if (!isWithin(payload.timeLimitMs, 50, 30000)) errors.push("Time limit must be between 50 and 30,000 ms.");
  if (!isWithin(payload.memoryLimitMb, 16, 1024)) errors.push("Memory limit must be between 16 and 1,024 MB.");
  if (!isWithin(payload.maxSubmissions, 1, 100)) errors.push("Submission limit must be between 1 and 100.");
  if (payload.testCases.length < 2 || payload.testCases.length > 50) errors.push("Add between 2 and 50 testcases.");
  if (!payload.testCases.some(({ isSample }) => isSample)) errors.push("Add at least one sample testcase.");
  if (!payload.testCases.some(({ isSample }) => !isSample)) errors.push("Add at least one hidden testcase.");
  payload.testCases.forEach((testCase, index) => {
    if (byteLength(testCase.input) > 65536) errors.push(`Testcase ${index + 1} input is too large.`);
    if (byteLength(testCase.expectedOutput) > 65536) errors.push(`Testcase ${index + 1} expected output is too large.`);
  });
  return errors;
}

function isWithin(value, minimum, maximum) {
  return Number.isInteger(value) && value >= minimum && value <= maximum;
}

function byteLength(value) {
  return new TextEncoder().encode(value).length;
}

function hasSafeMarkdownImages(description) {
  const imageStarts = description.match(/!\[/g)?.length ?? 0;
  const imagePattern = /!\[[^\]]*\]\(\s*([^\s)]+)(?:\s+["'][^"']*["'])?\s*\)/g;
  const destinations = [...description.matchAll(imagePattern)].map((match) => match[1]);
  if (destinations.length !== imageStarts) return false;

  return destinations.every((destination) => {
    try {
      return new URL(destination).protocol === "https:";
    } catch {
      return false;
    }
  });
}
