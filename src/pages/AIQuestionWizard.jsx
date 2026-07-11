// src/pages/AIQuestionWizard.jsx
import { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { Interview, Question } from '../lib/api';
import { generateQuestions, normalizeDifficulty, DIFFICULTY, DIFFICULTY_OPTIONS } from '../lib/llm';

// --- constants -------------------------------------------------------------

const MIN_QUESTIONS = 1;
const MAX_QUESTIONS = 10;
const DEFAULT_QUESTIONS = 5;
const QUESTION_MAX_LENGTH = 500;

const DIFFICULTY_BADGE_CLASS = {
  [DIFFICULTY.EASY]: 'text-bg-success',
  [DIFFICULTY.MEDIUM]: 'text-bg-warning',
  [DIFFICULTY.HARD]: 'text-bg-danger',
};

// --- helpers -----------------------------------------------------------

function clampQuestionText(text, max = QUESTION_MAX_LENGTH) {
  const t = String(text || '').trim();
  return t.length > max ? t.slice(0, max) : t;
}

function clampNumQuestions(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_QUESTIONS;
  return Math.max(MIN_QUESTIONS, Math.min(MAX_QUESTIONS, Math.round(n)));
}

// --- component -----------------------------------------------------------

export default function AIQuestionWizard() {
  const { interviewId } = useParams();
  const navigate = useNavigate();

  const [interview, setInterview] = useState(null);
  const [form, setForm] = useState({
    role: '',
    description: '',
    num: DEFAULT_QUESTIONS,
    difficulty: DIFFICULTY.MEDIUM,
    difficultyMix: true,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [generated, setGenerated] = useState([]); // [{ question, difficulty }, ...]
  const [selected, setSelected] = useState({}); // { idx: true/false }
  const [working, setWorking] = useState(false);

  // Load interview and seed form with role/description
  useEffect(() => {
    (async () => {
      try {
        setLoading(true);
        const i = await Interview.getById(interviewId);
        if (!i) throw new Error('Interview not found');
        setInterview(i);
        setForm((f) => ({
          ...f,
          role: i.job_role || '',
          description: i.description || '',
        }));
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [interviewId]);

  function onChange(e) {
    const { name, type, checked, value } = e.target;
    setForm((f) => ({ ...f, [name]: type === 'checkbox' ? checked : value }));
  }

  async function onGenerate(e) {
    e.preventDefault();
    setError(null);
    setGenerated([]);
    setSelected({});

    try {
      setWorking(true);
      const list = await generateQuestions({
        role: form.role,
        description: form.description,
        num: clampNumQuestions(form.num),
        difficulty: form.difficulty,
        difficultyMix: !!form.difficultyMix,
      });

      const clean = list.map((q) => ({
        question: clampQuestionText(q.question),
        difficulty: normalizeDifficulty(q.difficulty),
      }));

      setGenerated(clean);
      setSelected(Object.fromEntries(clean.map((_, i) => [i, true])));
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setWorking(false);
    }
  }

  async function onInsertSelected() {
    setError(null);
    try {
      setWorking(true);
      const toInsert = generated.filter((_, i) => selected[i]);

      for (const q of toInsert) {
        const question = clampQuestionText(q.question);
        const difficulty = normalizeDifficulty(q.difficulty);
        if (!question) continue; // skip empties safely

        await Question.create(interviewId, { question, difficulty });
      }

      navigate(`/interviews/${interviewId}/questions`);
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setWorking(false);
    }
  }

  const selectedCount = Object.values(selected).filter(Boolean).length;

  if (loading) return <p>Loading…</p>;

  return (
    <div className="container" style={{ maxWidth: 900 }}>
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h1 className="h3 m-0">AI Question Generator — {interview?.title}</h1>
        <Link className="btn btn-light" to={`/interviews/${interviewId}/questions`}>
          ← Back
        </Link>
      </div>

      {error && (
        <div className="alert alert-warning" aria-live="polite">
          {error}
        </div>
      )}

      <form onSubmit={onGenerate} className="card mb-4">
        <div className="card-body vstack gap-3">
          <div className="row g-3">
            <div className="col-12 col-md-6">
              <label className="form-label">Role</label>
              <input
                className="form-control"
                name="role"
                value={form.role}
                onChange={onChange}
                placeholder="e.g., Frontend Engineer"
              />
            </div>

            <div className="col-6 col-md-2">
              <label className="form-label">Questions</label>
              <input
                type="number"
                min={MIN_QUESTIONS}
                max={MAX_QUESTIONS}
                className="form-control"
                name="num"
                value={form.num}
                onChange={onChange}
              />
            </div>

            <div className="col-6 col-md-2">
              <label className="form-label">Difficulty</label>
              <select
                className="form-select"
                name="difficulty"
                value={form.difficulty}
                onChange={onChange}
                disabled={form.difficultyMix}
              >
                {DIFFICULTY_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <div className="col-12 col-md-2 d-flex align-items-end">
              <div className="form-check">
                <input
                  className="form-check-input"
                  id="mix"
                  type="checkbox"
                  name="difficultyMix"
                  checked={!!form.difficultyMix}
                  onChange={onChange}
                />
                <label className="form-check-label" htmlFor="mix">
                  Mix Difficulties
                </label>
              </div>
            </div>
          </div>

          <div>
            <label className="form-label">Description / Context</label>
            <textarea
              className="form-control"
              rows={4}
              name="description"
              value={form.description}
              onChange={onChange}
              placeholder="Paste role summary, stack, and responsibilities"
            />
          </div>

          <div className="d-flex gap-2">
            <button className="btn btn-primary" disabled={working}>
              {working ? 'Generating…' : 'Generate questions'}
            </button>
          </div>
        </div>
      </form>

      {generated.length > 0 && (
        <div className="card">
          <div className="card-body">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <h2 className="h6 m-0">
                Preview &amp; select ({selectedCount} of {generated.length} selected)
              </h2>
              <button
                className="btn btn-success btn-sm"
                disabled={working || selectedCount === 0}
                onClick={onInsertSelected}
              >
                {working ? 'Inserting…' : 'Insert selected'}
              </button>
            </div>

            <div className="vstack gap-3">
              {generated.map((q, i) => {
                const difficulty = normalizeDifficulty(q.difficulty);
                return (
                  <div key={i} className="border rounded p-3">
                    <div className="d-flex justify-content-between align-items-start">
                      <div className="form-check">
                        <input
                          className="form-check-input me-2"
                          type="checkbox"
                          checked={!!selected[i]}
                          onChange={(e) =>
                            setSelected((s) => ({ ...s, [i]: e.target.checked }))
                          }
                          id={`sel-${i}`}
                        />
                        <label className="form-check-label fw-semibold" htmlFor={`sel-${i}`}>
                          Question {i + 1}
                        </label>
                      </div>
                      <span className={`badge ${DIFFICULTY_BADGE_CLASS[difficulty]}`}>
                        {difficulty}
                      </span>
                    </div>
                    <div className="mt-2" style={{ whiteSpace: 'pre-wrap' }}>
                      {clampQuestionText(q.question)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}