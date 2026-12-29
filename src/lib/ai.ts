type DescribeInput = {
  fileName: string;
  mimeType: string;
  extractedText?: string;
  frames?: string[];
  durationSec?: number;
};

type NoteInput = {
  title: string;
  summary: string;
  createdAt: string;
  sourceName?: string;
  bullets?: string[];
  extractedText?: string;
};

type AskInput = {
  question: string;
  notes: NoteInput[];
  history?: { role?: string; text?: string }[];
};

const DESK_KINDS = new Set(["grab", "upload", "library", "notes", "notes-pdf", "prompt", "note", "tool", "tools", "ask"]);
const DESK_TOOLS = new Set(["jpg-pdf", "pdf-jpg", "merge", "split", "compress", "resize", "convert", "bg", "rotate", "flip", "grayscale", "crop", "watermark", "rotate-pdf", "pdf-svg", "image-svg", "svg-image", "invert", "blur", "image-info", "pdf-pages"]);
const GRAB_QUALITIES = new Set(["best", "1080", "720", "480", "audio", "thumbnail", "image"]);

function localDescribe(input: DescribeInput) {
  const text = (input.extractedText || "").trim();
  const snippet = text.slice(0, 280);
  const titleBase = input.fileName.replace(/\.[^.]+$/, "") || "Saved file";
  return {
    title: titleBase.slice(0, 80),
    summary: snippet
      ? snippet
      : `Saved ${input.mimeType || "file"} named ${input.fileName}. Review it tomorrow and practice the main idea.`,
    bullets: [
      `Source file: ${input.fileName}`,
      input.durationSec ? `Length: about ${Math.round(input.durationSec)} seconds` : "Open the file and skim the key points",
      "Write 3 takeaways in your own words",
    ],
    skillHint: "Spend 10 minutes tomorrow recalling this without looking.",
    source: "local" as const,
  };
}

function localAsk(input: AskInput) {
  const q = input.question.toLowerCase();
  const hits = input.notes.filter((note) =>
    `${note.title} ${note.summary} ${note.sourceName ?? ""} ${note.createdAt} ${(note.bullets || []).join(" ")} ${note.extractedText ?? ""}`.toLowerCase().includes(q),
  );
  if (!input.notes.length) {
    return { kind: "ask" as const, answer: "You have no notes yet. Describe a saved file first.", source: "local" as const };
  }
  if (!hits.length) {
    const latest = input.notes.slice(0, 5).map((note) => `${note.title} (${note.createdAt.slice(0, 10)})`);
    return {
      kind: "ask" as const,
      answer: `I could not find a direct match. Recent notes: ${latest.join("; ")}`,
      source: "local" as const,
    };
  }
  return {
    kind: "ask" as const,
    answer: hits
      .slice(0, 5)
      .map((note) => `${note.title} on ${note.createdAt.slice(0, 10)}: ${note.summary}`)
      .join("\n"),
    source: "local" as const,
  };
}

function compactNotes(question: string, notes: NoteInput[]) {
  const words = question.toLowerCase().split(/[^a-z0-9\u0600-\u06ff]+/).filter((word) => word.length > 2);
  return notes
    .map((note, index) => {
      const hay = `${note.title} ${note.summary} ${note.sourceName ?? ""} ${(note.bullets || []).join(" ")} ${(note.extractedText || "").slice(0, 400)}`.toLowerCase();
      const score = words.reduce((sum, word) => sum + (hay.includes(word) ? 1 : 0), 0) + (index < 2 ? 0.2 : 0);
      return { note, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(({ note }) => ({
      t: note.title.slice(0, 60),
      s: note.summary.slice(0, 160),
      x: (note.extractedText || "").slice(0, 220),
    }));
}

function readJson(content: string) {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
    return { answer: trimmed };
  }
}

async function chat(messages: { role: string; content: unknown }[], maxTokens: number) {
  const key = process.env.AI_API_KEY;
  if (!key) return null;
  const base = (process.env.AI_BASE_URL || "https://api.thehive.ai/api/v3").replace(/\/$/, "");
  const model = process.env.AI_MODEL || "deepseek-ai/deepseek-v4.1-flash-1017";
  const payload = JSON.stringify({
    model,
    stream: false,
    temperature: 0.2,
    reasoning_effort: "none",
    max_completion_tokens: maxTokens,
    messages,
  });
  let response: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      response = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: payload,
      });
      if (response.ok) break;
    } catch (error) {
      if (attempt === 1) throw error;
    }
  }
  if (!response?.ok) {
    throw new Error("AI provider failed");
  }
  const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("Empty AI response");
  return readJson(content);
}

export async function describeFile(input: DescribeInput) {
  try {
    const frames = (input.frames || []).slice(0, 2).map((url) => ({
      type: "image_url",
      image_url: { url },
    }));
    const result = await chat(
      [
        {
          role: "system",
          content: "Make a short study note from the user's file. JSON only: title, summary, bullets (3), skillHint.",
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                fileName: input.fileName,
                mimeType: input.mimeType,
                durationSec: input.durationSec,
                extractedText: (input.extractedText || "").slice(0, 1800),
              }),
            },
            ...frames,
          ],
        },
      ],
      220,
    );
    if (!result) return localDescribe(input);
    return {
      title: String(result.title || input.fileName).slice(0, 80),
      summary: String(result.summary || "").slice(0, 800),
      bullets: Array.isArray(result.bullets) ? result.bullets.map(String).slice(0, 4) : [],
      skillHint: String(result.skillHint || "Review this note tomorrow."),
      source: "ai" as const,
    };
  } catch {
    return localDescribe(input);
  }
}

const TOOL_AI: Record<string, string> = {
  summarize: "Summarize the text in the user's language. Keep it short.",
  grammar: "Fix grammar and spelling. Keep the original language and meaning.",
  notes: "Turn the text into short study notes with a title and 4 bullets.",
  describe: "Describe the image from the given text or file hint. Keep it to 3 short sentences.",
};

export async function runToolAi(task: string, text: string) {
  const instruction = TOOL_AI[task] || TOOL_AI.summarize;
  try {
    const result = await chat(
      [
        { role: "system", content: `Keeply tool. Reply JSON only: {answer}. ${instruction}` },
        { role: "user", content: text.slice(0, 6000) },
      ],
      220,
    );
    const answer = String(result?.answer || "").trim();
    if (answer) return answer.slice(0, 1800);
  } catch {
    /* local fallback below */
  }
  if (task === "grammar") return text.trim();
  if (task === "notes") return `Notes\n${text.trim().slice(0, 500)}`;
  if (task === "describe") return text.trim() ? `Visible text: ${text.trim().slice(0, 280)}` : "No readable text was found in this photo.";
  return text.trim().slice(0, 400) || "Nothing to summarize.";
}

export async function askNotes(input: AskInput) {
  try {
    const result = await chat(
      [
        {
          role: "system",
          content:
            "Keeply desk. Reply JSON only: {kind,answer,tool,quality,url}. kind is grab, upload, library, notes, notes-pdf, prompt, note, tool, tools, or ask. tool is jpg-pdf, pdf-jpg, merge, split, compress, resize, convert, bg, rotate, flip, grayscale, crop, watermark, rotate-pdf, pdf-svg, image-svg, svg-image, invert, blur, image-info, or pdf-pages. If the user wants another daily tool, kind is tools. quality is best, 1080, 720, 480, audio, thumbnail, or image. Understand English and Roman Urdu. Keep answer short and in the user's language. ask answers only from the given notes. If notes do not contain it, say to make a note. Grab only a link the user owns or may keep.",
        },
        {
          role: "user",
          content: JSON.stringify({
            q: input.question.slice(0, 280),
            h: (input.history || []).slice(-4).map((item) => ({
              r: item.role === "assistant" ? "a" : "u",
              t: String(item.text || "").slice(0, 160),
            })),
            n: compactNotes(input.question, input.notes),
          }),
        },
      ],
      160,
    );
    if (!result) return localAsk(input);
    const kind = DESK_KINDS.has(String(result.kind)) ? String(result.kind) : "ask";
    const tool = DESK_TOOLS.has(String(result.tool)) ? String(result.tool) : undefined;
    const quality = GRAB_QUALITIES.has(String(result.quality)) ? String(result.quality) : undefined;
    const url = typeof result.url === "string" && /^https?:\/\//i.test(result.url) ? result.url.slice(0, 500) : undefined;
    return {
      kind,
      tool,
      quality,
      url,
      answer: String(result.answer || "").slice(0, 700),
      source: "ai" as const,
    };
  } catch {
    return localAsk(input);
  }
}
