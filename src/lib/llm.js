// src/lib/llm.js

const env = (typeof import.meta !== 'undefined' && import.meta.env) || {};

// --- Config ---------------------------------------------------------------

const API_KEY = env.VITE_OPENROUTER_API_KEY || '';
const API_URL = 'https://openrouter.ai/api/v1';
const MODEL = 'openrouter/free';

// Enable mock if user asked OR in demo OR when no key is provided.
const MOCK = String(env.VITE_MOCK_AI) === '1' || String(env.VITE_DEMO) === '1' || !API_KEY;

// --- Constants (avoid magic strings) ---------------------------------------

export const DIFFICULTY = Object.freeze({
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
});

export const DIFFICULTY_OPTIONS = Object.values(DIFFICULTY);

// The categories of question the AI is required to draw from so that a
// generated set never collapses into "define X" style questions.
const QUESTION_CATEGORIES = [
  'Technical Knowledge',
  'Debugging',
  'Architecture',
  'Scenario-Based',
  'Behavioural',
  'Trade-offs',
  'System Design',
  'Performance',
  'Security',
  'Testing',
  'Code Review',
];

// --- Public API --------------------------------------------------------

/**
 * Generate a set of interview questions for a given role/description.
 *
 * @param {Object} params
 * @param {string} params.role
 * @param {string} params.description
 * @param {number} params.num
 * @param {string} [params.difficulty] - one of DIFFICULTY, used when difficultyMix is false
 * @param {boolean} [params.difficultyMix] - when true, generate a roughly equal split of Easy/Medium/Hard
 */
export async function generateQuestions({
  role,
  description,
  num = 5,
  difficulty = DIFFICULTY.MEDIUM,
  difficultyMix = true,
}) {
  const count = clampCount(num);
  const plan = buildDifficultyPlan(count, difficulty, difficultyMix);

  if (MOCK) {
    return normalizeQuestions(makeMockQuestions({ role, description, plan }), count);
  }

  const systemPrompt = buildSystemPrompt();
  const userPrompt = buildUserPrompt({ role, description, plan, difficultyMix });

  const res = await fetch(`${API_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${API_KEY}`,
      "HTTP-Referer": window.location.origin,
      "X-Title": "OpenHire Interview Manager",
},
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: difficultyMix ? 0.85 : 0.75,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`OpenRouter request failed (${res.status}): ${text || res.statusText}`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content?.trim();

  if (!content) {
    throw new Error('OpenRouter response did not contain any content to parse.');
  }

  const rawQuestions = parseQuestionsJson(content);
  return normalizeQuestions(rawQuestions, count);
}

// --- Prompt engineering -----------------------------------------------

function buildSystemPrompt() {
  return [
    'You are a Senior Technical Interviewer with 15+ years of experience designing interview loops at companies like Google, Microsoft, Amazon, and Atlassian.',
    'You write interview questions that are specific, realistic, and grounded in real engineering work — never generic definition questions such as "What is React?" or vague prompts like "Discuss debugging" or "Explain performance".',
    'Every question must sound like something a candidate would actually be asked in a real interview: tied to a concrete scenario, trade-off, system, or situation relevant to the role and job description you are given.',
    'Vary the style of the questions — mix technical knowledge, debugging, architecture, scenario-based, behavioural, trade-off, system design, performance, security, testing, and code-review questions. Do not repeat the same angle twice.',
    '',
    'You must respond with STRICT JSON ONLY.',
    'Do not include markdown formatting, code fences, explanations, commentary, numbering, or introductions of any kind.',
    'Output must be a single raw JSON array, and nothing else, in exactly this shape:',
    '[{"question":"...","difficulty":"Easy"}]',
    `Each "difficulty" value must be exactly one of: ${DIFFICULTY_OPTIONS.join(', ')}.`,
  ].join('\n');
}

function buildUserPrompt({ role, description, plan, difficultyMix }) {
  const roleLine = `Role: ${role?.trim() || 'Software Engineer'}`;
  const descriptionLine = `Job description:\n${description?.trim() || 'No additional description provided.'}`;

  const difficultyLine = difficultyMix
    ? `Difficulty mix required: ${plan.map((p) => `${p.count} ${p.difficulty}`).join(', ')} (total ${plan.reduce((sum, p) => sum + p.count, 0)} questions).`
    : `Difficulty: every question must be "${plan[0].difficulty}" (${plan[0].count} questions total).`;

  return [
    roleLine,
    descriptionLine,
    difficultyLine,
    `Question categories to draw from (mix these, do not use only one): ${QUESTION_CATEGORIES.join(', ')}.`,
    '',
    'Requirements:',
    '- Every question must be concrete and realistic, referencing technologies, situations, or responsibilities implied by the role and description above.',
    '- Do not write generic definition questions ("What is X?") or single-word prompts ("Discuss Y", "Explain Z").',
    '- Do not repeat the same question theme twice.',
    '- Tailor the technical focus to the role (e.g. a Frontend Engineer should get React/accessibility/rendering/state-management questions; a Backend Engineer should get database/API/scaling/concurrency questions; a Game Developer should get rendering/physics/optimisation/memory questions).',
    '- Return JSON only — no markdown, no code fences, no prose, no numbering, no explanations.',
    '- Return exactly the JSON array shape described in the system prompt, with the exact number of items requested above.',
  ].join('\n');
}

// --- Difficulty planning -------------------------------------------------

function clampCount(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return 5;
  return Math.max(1, Math.min(20, Math.round(n)));
}

/**
 * Build a plan of how many questions to request per difficulty.
 * Returns an array like [{ difficulty: 'Easy', count: 2 }, ...]
 */
function buildDifficultyPlan(count, difficulty, difficultyMix) {
  if (!difficultyMix) {
    return [{ difficulty: normalizeDifficulty(difficulty), count }];
  }

  const base = Math.floor(count / DIFFICULTY_OPTIONS.length);
  const remainder = count % DIFFICULTY_OPTIONS.length;

  return DIFFICULTY_OPTIONS.map((d, i) => ({
    difficulty: d,
    // distribute the remainder across the first N difficulties
    count: base + (i < remainder ? 1 : 0),
  })).filter((p) => p.count > 0);
}

// --- JSON parsing / robustness -------------------------------------------

function stripCodeFences(text) {
  let t = text.trim();
  if (t.startsWith('```')) {
    // Remove opening fence, optionally with a language tag like ```json
    t = t.replace(/^```[a-zA-Z]*\s*/, '');
    // Remove a trailing fence if present
    t = t.replace(/```\s*$/, '');
  }
  return t.trim();
}

function extractJsonArrayText(raw) {
  let text = stripCodeFences(String(raw || ''));

  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start !== -1 && end !== -1 && end > start) {
    text = text.slice(start, end + 1);
  }
  return text.trim();
}

function parseQuestionsJson(raw) {
  const candidate = extractJsonArrayText(raw);

  if (!candidate) {
    throw new Error('AI response was empty after stripping markdown/whitespace.');
  }

  try {
    const parsed = JSON.parse(candidate);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.questions)) return parsed.questions;
    throw new Error('Parsed JSON was not an array or { questions: [...] } object.');
  } catch (err) {
    throw new Error(
      `Could not parse a valid question list from the AI response. (${err.message})`
    );
  }
}

// --- Normalization ---------------------------------------------------------

export function normalizeDifficulty(raw) {
  const dl = String(raw ?? '').trim().toLowerCase();

  if (!dl) return DIFFICULTY.MEDIUM;
  if (dl.includes('easy') || dl.includes('beginner') || dl.includes('junior')) return DIFFICULTY.EASY;
  if (dl.includes('hard') || dl.includes('advanced') || dl.includes('senior') || dl.includes('expert')) {
    return DIFFICULTY.HARD;
  }
  if (dl.includes('medium') || dl.includes('intermediate') || dl.includes('mid')) return DIFFICULTY.MEDIUM;

  return DIFFICULTY.MEDIUM;
}

function normalizeQuestions(arr, num) {
  if (!Array.isArray(arr) || arr.length === 0) {
    throw new Error('AI response did not contain any usable questions.');
  }

  const seen = new Set();
  const cleaned = [];

  for (const item of arr) {
    const question = String(item?.question ?? '').trim();
    if (!question || seen.has(question.toLowerCase())) continue;
    seen.add(question.toLowerCase());
    cleaned.push({
      question,
      difficulty: normalizeDifficulty(item?.difficulty),
    });
  }

  if (cleaned.length === 0) {
    throw new Error('AI response only contained empty or duplicate questions.');
  }

  return cleaned.slice(0, num);
}

// --- Mock mode -------------------------------------------------------------

const ROLE_TOPIC_LIBRARY = [
  {
    match: /front[\s-]?end|react|vue|angular|ui\b/i,
    topics: [
      'a component re-rendering far more often than expected',
      'choosing between global state, context, and local state for a feature',
      'making a data-heavy table accessible to screen reader users',
      'a layout shift caused by late-loading web fonts',
      'deciding what to code-split in a large bundle',
      'debugging a memory leak in a long-running single-page app',
      'reviewing a pull request that introduces a new state management pattern',
    ],
  },
  {
    match: /back[\s-]?end|api|node|server|django|rails|spring/i,
    topics: [
      'a database query that becomes slow as a table grows past a million rows',
      'designing an API that needs to stay backward compatible across versions',
      'a race condition between two services writing to the same record',
      'introducing caching for an endpoint that returns computed data',
      'handling a sudden 10x spike in traffic on one endpoint',
      'deciding between synchronous and message-queue based processing',
      'reviewing a pull request that adds a new authentication flow',
    ],
  },
  {
    match: /game/i,
    topics: [
      'a frame rate drop that only happens in one level of a game',
      'structuring an entity-component system for a large open-world game',
      'physics jitter when many objects collide at once',
      'streaming assets in without causing a hitch on a low-end device',
      'synchronising game state across players in a multiplayer match',
      'reducing memory usage on a console with tight budgets',
      'reviewing a pull request that changes the core game loop timing',
    ],
  },
  {
    match: /mobile|ios|android|flutter|react native/i,
    topics: [
      'an app that drains battery faster than expected in the background',
      'syncing local data with a server when the device is offline',
      'a slow cold-start time on lower-end devices',
      'handling a breaking change in a platform API across OS versions',
      'reviewing a pull request that changes how push notifications are handled',
    ],
  },
  {
    match: /data|ml|machine learning|analytics/i,
    topics: [
      'a data pipeline that silently drops rows during transformation',
      'choosing a data model for an analytics dashboard with heavy aggregation',
      'a model whose accuracy degrades in production compared to training',
      'debugging inconsistent results between two runs of the same pipeline',
      'reviewing a pull request that changes a core ETL job',
    ],
  },
  {
    match: /devops|sre|infrastructure|platform/i,
    topics: [
      'a deployment that works in staging but fails in production',
      'designing a rollback strategy for a risky release',
      'an incident where a service is repeatedly restarting under load',
      'reducing CI pipeline time without losing test coverage',
      'reviewing a pull request that changes infrastructure-as-code for production',
    ],
  },
];

const GENERIC_TOPICS = [
  'a production incident that needs to be triaged under time pressure',
  'a disagreement with a teammate over a technical approach',
  'a system that needs to scale to handle significantly more load',
  'a legacy codebase with little test coverage that needs a risky change',
  'reviewing a pull request that introduces a subtle bug',
  'a decision between a quick fix and a more durable long-term solution',
  'onboarding a new engineer onto an unfamiliar part of the codebase',
];

function getTopicsForRole(role) {
  const found = ROLE_TOPIC_LIBRARY.find((entry) => entry.match.test(role || ''));
  const topics = found ? found.topics : [];
  return [...topics, ...GENERIC_TOPICS];
}

const CATEGORY_TEMPLATES = {
  'Technical Knowledge': (role, topic) =>
    `For a ${role}, walk me through how you'd approach ${topic}. What tools or techniques would you reach for first?`,
  Debugging: (role, topic) =>
    `You're working as a ${role} and encounter ${topic}. How would you go about diagnosing the root cause?`,
  Architecture: (role, topic) =>
    `As a ${role}, how would you design a system to avoid ${topic} in the first place?`,
  'Scenario-Based': (role, topic) =>
    `Imagine you're a ${role} and your team is dealing with ${topic} right before a major release. Walk me through what you'd do.`,
  Behavioural: (role) =>
    `As a ${role}, tell me about a time you disagreed with a teammate about a technical decision. How did you handle it, and what was the outcome?`,
  'Trade-offs': (role, topic) =>
    `As a ${role}, what trade-offs would you weigh when deciding how to handle ${topic}?`,
  'System Design': (role, topic) =>
    `Design a solution, as a ${role}, that specifically guards against ${topic} at scale. What are the key components?`,
  Performance: (role, topic) =>
    `As a ${role}, how would you measure and improve performance in a situation involving ${topic}?`,
  Security: (role, topic) =>
    `What security considerations would you keep in mind as a ${role} when dealing with ${topic}?`,
  Testing: (role, topic) =>
    `As a ${role}, how would you write tests to catch ${topic} before it reaches production?`,
  'Code Review': (role, topic) =>
    `You're reviewing a pull request as a ${role} that touches ${topic}. What would you look for before approving it?`,
};

function makeMockQuestions({ role, description, plan }) {
  const roleLabel = (role || 'Software Engineer').trim();
  const topics = getTopicsForRole(roleLabel);
  const categories = QUESTION_CATEGORIES;

  const questions = [];
  let topicIndex = 0;
  let categoryIndex = 0;

  for (const { difficulty, count } of plan) {
    for (let i = 0; i < count; i++) {
      const topic = topics[topicIndex % topics.length];
      const category = categories[categoryIndex % categories.length];
      const template = CATEGORY_TEMPLATES[category];

      questions.push({
        question: template(roleLabel, topic),
        difficulty,
      });

      topicIndex++;
      categoryIndex++;
    }
  }

  // description is accepted for API symmetry with the live path; mock mode
  // keeps templates role-driven rather than trying to parse free text.
  void description;

  return questions;
}