# Anchor Studio

A mobile-first PWA for creating grounded reframes, personal voice mantras, and
downloadable vision cards during high-pressure moments.

## Product flow

1. Pick a pressure trigger or describe the current situation.
2. Generate a grounded reframe and six-line mantra with Gemini, Anthropic, or OpenAI.
3. Speak or sing the mantra over one of three Web Audio ambient beds.
4. Save voice recordings offline in IndexedDB.
5. Combine a selfie, mantra lines, and generated copy into a downloadable
   1080 × 1350 vision card.

The ambient tracks are synthesized in the browser, recordings never leave the
device, and generated responses are cached in local storage.

## Local setup

Use Node.js 20.9 or newer.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Microphone capture requires `localhost` or HTTPS. The service worker registers
only in production, so test installation with `npm run build && npm start`.

## Environment variables

- `LLM_PROVIDER`: `gemini`, `anthropic` (default), or `openai`
- `LLM_MODEL`: optional provider-compatible model override
- `GEMINI_API_KEY`: required when using Gemini
- `ANTHROPIC_API_KEY`: required when using Anthropic
- `OPENAI_API_KEY`: required when using OpenAI

Keys are read only in the server route and are never exposed to the browser.
If the configured provider is unavailable, the app returns a safe built-in
grounding response rather than failing the flow.

## Safety and cost controls

- Requests are limited to 250 characters.
- Model output is capped at 350 tokens and validated before use.
- Possible self-harm language receives a human-support and crisis-resource
  response instead of performance coaching.
- Each server instance permits 10 generations per IP per hour.
- The rate limit is intentionally dependency-free. Serverless instances do not
  share memory, so use a durable rate-limit service before high-volume launch.
- Client-side trigger caching avoids repeat generations on the same device.

This is a wellbeing tool, not medical care, diagnosis, or crisis treatment.

## Quality checks

```bash
npm run lint
npx tsc --noEmit
npm run build
```

## Deploy to Vercel

1. Import this GitHub repository into Vercel.
2. Add `LLM_PROVIDER`, `LLM_MODEL`, and the selected provider API key under
   **Project Settings → Environment Variables**.
3. Deploy. Vercel supplies HTTPS, which is required for microphone and PWA
   features.
4. On iOS, use **Share → Add to Home Screen**. On Android Chrome, use
   **Install app**.

Do not place API keys in client code or commit `.env.local`; `.env*` is ignored
except for the blank `.env.example` template.
