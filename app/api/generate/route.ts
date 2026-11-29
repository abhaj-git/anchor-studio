import { NextRequest, NextResponse } from "next/server";
import type { Generation } from "@/lib/types";

export const runtime = "nodejs";

const WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS = 10;
const requests = new Map<string, number[]>();

const SYSTEM_PROMPT = `You are the writing engine for Anchor Studio, a grounding tool for high achievers under acute pressure.
Return only valid JSON with exactly these fields:
{
  "title": "3–5 words",
  "reframe": "2–3 sentences",
  "mantraLyrics": ["line 1", "line 2", "line 3", "line 4", "line 5", "line 6"],
  "visualCaption": "6–8 words"
}

Rules:
- Acknowledge the user's realistic pressure without diagnosing, giving clinical/medical advice, or promising an outcome.
- Avoid toxic positivity, platitudes, clichés, therapy-speak, and phrases like "everything happens for a reason."
- Anchor the reframe in evidence, preparation, agency, and the next manageable action.
- Write exactly six short lyric lines with a steady cadence that is easy to speak or sing over an 85 BPM ambient beat.
- Never imitate a living artist or quote copyrighted lyrics.
- If the input contains possible self-harm or suicide language, gently prioritize immediate human support and crisis resources over performance coaching.
- Keep the complete response concise.`;

const fallback: Generation = {
  title: "Return To Center",
  reframe:
    "This moment carries weight because the work matters to you. You do not need perfect certainty to take one clear, capable next step.",
  mantraLyrics: [
    "I can meet this moment",
    "One clear breath at a time",
    "I know more than fear says",
    "My steady voice is mine",
    "I choose the next right action",
    "And let my skill come through",
  ],
  visualCaption: "Steady is a powerful way forward",
};

const crisisFallback: Generation = {
  title: "Reach For Support",
  reframe:
    "You should not have to carry this moment alone. Please pause and contact someone you trust now; if you may act on these thoughts, call local emergency services or a crisis line—in the U.S. or Canada, call or text 988.",
  mantraLyrics: [
    "I pause and stay right here",
    "I reach for someone safe",
    "This moment can be shared",
    "A voice can meet me now",
    "I choose support beside me",
    "I do not stand alone",
  ],
  visualCaption: "Pause now and reach toward real support",
};

function hasCrisisLanguage(value: string) {
  return /\b(kill myself|suicide|suicidal|end my life|self[- ]?harm|hurt myself|don'?t want to live)\b/i.test(
    value,
  );
}

function getIp(request: NextRequest) {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

function isRateLimited(ip: string) {
  const now = Date.now();
  const recent = (requests.get(ip) ?? []).filter(
    (timestamp) => now - timestamp < WINDOW_MS,
  );

  if (recent.length >= MAX_REQUESTS) {
    requests.set(ip, recent);
    return true;
  }

  recent.push(now);
  requests.set(ip, recent);
  return false;
}

function extractJson(value: string) {
  const match = value.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("No JSON object in model response");
  return JSON.parse(match[0]) as unknown;
}

function normalizeGeneration(value: unknown): Generation {
  if (!value || typeof value !== "object") throw new Error("Invalid response");
  const candidate = value as Record<string, unknown>;
  const lyrics = Array.isArray(candidate.mantraLyrics)
    ? candidate.mantraLyrics.filter((line): line is string => typeof line === "string")
    : [];

  if (
    typeof candidate.title !== "string" ||
    typeof candidate.reframe !== "string" ||
    typeof candidate.visualCaption !== "string" ||
    lyrics.length !== 6
  ) {
    throw new Error("Model response did not match schema");
  }

  return {
    title: candidate.title.slice(0, 80),
    reframe: candidate.reframe.slice(0, 700),
    mantraLyrics: lyrics.map((line) => line.slice(0, 100)),
    visualCaption: candidate.visualCaption.slice(0, 120),
  };
}

async function generateWithAnthropic(situation: string) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not configured");

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: process.env.LLM_MODEL || "claude-haiku-4-5",
      max_tokens: 350,
      temperature: 0.7,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `Create a grounded reframe and mantra for: ${situation}`,
        },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`Anthropic request failed with ${response.status}`);
  }

  const data = (await response.json()) as {
    content?: Array<{ type: string; text?: string }>;
  };
  const text = data.content?.find((item) => item.type === "text")?.text;
  if (!text) throw new Error("Anthropic returned no text");
  return normalizeGeneration(extractJson(text));
}

async function generateWithOpenAI(situation: string) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not configured");

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: process.env.LLM_MODEL || "gpt-4o-mini",
      max_tokens: 350,
      temperature: 0.7,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: `Create a grounded reframe and mantra for: ${situation}`,
        },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI request failed with ${response.status}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error("OpenAI returned no text");
  return normalizeGeneration(extractJson(text));
}

async function generateWithGemini(situation: string) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");

  const model = process.env.LLM_MODEL || "gemini-2.5-flash";
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `Create a grounded reframe and mantra for: ${situation}`,
              },
            ],
          },
        ],
        generationConfig: {
          maxOutputTokens: 350,
          temperature: 0.7,
          responseMimeType: "application/json",
        },
      }),
    },
  );

  if (!response.ok) {
    throw new Error(`Gemini request failed with ${response.status}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const text = data.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || "")
    .join("");
  if (!text) throw new Error("Gemini returned no text");
  return normalizeGeneration(extractJson(text));
}

export async function POST(request: NextRequest) {
  const ip = getIp(request);
  if (isRateLimited(ip)) {
    return NextResponse.json(
      {
        error:
          "You’ve created several anchors this hour. Revisit one you saved, then try again a little later.",
      },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Please send a valid request." }, { status: 400 });
  }

  const situation =
    body && typeof body === "object" && "situation" in body
      ? (body as { situation?: unknown }).situation
      : undefined;

  if (typeof situation !== "string" || !situation.trim()) {
    return NextResponse.json(
      { error: "Tell us what is creating pressure right now." },
      { status: 400 },
    );
  }

  const cleaned = situation.trim();
  if (cleaned.length > 250) {
    return NextResponse.json(
      { error: "Keep the situation to 250 characters or fewer." },
      { status: 400 },
    );
  }

  if (hasCrisisLanguage(cleaned)) {
    return NextResponse.json(crisisFallback);
  }

  try {
    const provider = (process.env.LLM_PROVIDER || "anthropic").toLowerCase();
    const result = await (provider === "gemini"
      ? generateWithGemini(cleaned)
      : provider === "openai"
        ? generateWithOpenAI(cleaned)
        : generateWithAnthropic(cleaned));
    return NextResponse.json(result);
  } catch (error) {
    console.error("Generation failed:", error);
    return NextResponse.json({
      ...fallback,
      notice:
        "The writing service is temporarily unavailable, so we prepared a grounded anchor for you.",
    });
  }
}
