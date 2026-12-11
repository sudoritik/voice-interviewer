# Voice Interviewer

A real-time, spoken technical interview practice platform. You sign in, pick a topic (JavaScript, React, or Node.js), and hold a voice conversation with an AI interviewer that asks one question at a time, follows up on your answers, and adapts to what you say. When you finish — by saying so or by clicking **End interview** — your answers are evaluated automatically and you receive a structured feedback report with an overall score, strengths, weaknesses, and recommendations.

Interview practice usually requires a willing human partner or typing answers into a static quiz. Voice Interviewer removes both constraints: it runs entirely in the browser, needs only a microphone, and gives feedback specific to the conversation you actually had.

## Features

- **Real-time voice interviews** over WebRTC (LiveKit), with natural interruption (barge-in) — you can talk over the interviewer at any moment.
- **Conversational AI interviewer** with full conversation context: warm-up question first, then progressively deeper follow-ups based on your previous answers.
- **Speech-to-text and text-to-speech** via Deepgram (Nova-3 STT, Aura-2 TTS) for natural spoken interaction.
- **Two ways to end:** say you want to stop (the interviewer says goodbye first), or click **End interview** (speech stops immediately, no farewell). Both paths run the same evaluation workflow, protected by a single-flight guard so it can never run twice.
- **Transcript collection** of both sides of the conversation, captured in memory during the interview.
- **Structured evaluation** of technical correctness, conceptual understanding, reasoning, and clarity — delivered as an overall score (0–100), strengths, weaknesses, recommendations, and topic-wise feedback.
- **Report delivery** over LiveKit's reliable data channel, displayed in the browser and kept visible after the agent leaves. Reports are temporary (held in browser memory only; nothing is stored).
- **Google authentication** (Auth.js, JWT sessions). The interview workspace and the LiveKit token endpoint are protected server-side; unauthenticated requests are rejected.

## Demo

> **Live demo:** _deployment URL coming soon — placeholder, not yet deployed._

## Architecture

The system has four runtime parts:

- **Next.js frontend** (`apps/web`) — landing page, Google sign-in, protected interview workspace, LiveKit room connection, microphone/audio handling, and report rendering.
- **Token API** (Next.js route handler) — the only backend endpoint. After verifying the user's session server-side, it mints a short-lived LiveKit JWT and embeds an agent-dispatch configuration in it. LiveKit secrets never leave the server.
- **LiveKit Cloud** — room/media transport, workspace dispatch routing, and the reliable data channel used for the report.
- **LiveKit agent worker** (`apps/agent`) — a long-running Node.js process that registers as `voice-interviewer-agent`, receives a job when a candidate joins a dispatched room, and runs the full voice pipeline: Deepgram STT → OpenRouter LLM → Deepgram TTS inside one `AgentSession`. On completion it evaluates the transcript with a separate LLM call and publishes the report back through the room.

The shared package (`packages/shared`) holds the cross-app contract: the agent dispatch name, interview topics, and the transcript/report TypeScript types.

```mermaid
flowchart LR
    subgraph Browser["Browser — Next.js frontend"]
        UI["Landing / sign-in / interview workspace<br/>connect · microphone · report display"]
    end
    subgraph NextServer["Next.js server"]
        TOK["POST /api/livekit/token<br/>session check → JWT + dispatch config"]
        AUTH["Auth.js handlers<br/>Google OAuth · JWT sessions"]
    end
    subgraph LiveKit["LiveKit Cloud"]
        ROOM["Room: audio tracks + reliable data channel"]
        DISP["Dispatch → voice-interviewer-agent"]
    end
    subgraph Agent["Agent worker (Node.js)"]
        MAIN["main.ts — session, transcript capture,<br/>end-of-interview orchestration"]
        AGENT["agent.ts — instructions + end_interview tool"]
        EVAL["evaluation.ts — evaluate · validate · publish"]
    end
    DG["Deepgram<br/>STT (Nova-3) · TTS (Aura-2)"]
    OR["OpenRouter<br/>configured LLM model"]

    UI -- "1 · sign in (Google OAuth)" --> AUTH
    UI -- "2 · POST token request" --> TOK
    TOK -- "3 · JWT + dispatch config" --> UI
    UI -- "4 · join room, publish mic" --> ROOM
    TOK -. "on room creation" .-> DISP
    DISP -- "5 · job: room + metadata" --> MAIN
    ROOM -- "candidate audio" --> MAIN
    MAIN -- "STT" --> DG
    MAIN -- "LLM reply" --> AGENT
    AGENT -- "chat completion" --> OR
    AGENT -- "TTS text" --> DG
    MAIN -- "agent audio track" --> ROOM
    ROOM -- "playback in browser" --> UI
    UI -- "6 · reliable data: end-interview" --> MAIN
    MAIN -- "transcript snapshot" --> EVAL
    EVAL -- "evaluation request" --> OR
    EVAL -- "reliable data: interview-report" --> ROOM
    ROOM -- "report payload" --> UI
```

## Technology stack

| Layer | Technology |
|---|---|
| Monorepo | pnpm workspaces, Node.js 24, TypeScript 5.9 |
| Frontend | Next.js 16.5 (App Router), React 19, Tailwind CSS 4 |
| Authentication | Auth.js (`next-auth` 5.0.0-beta.32), Google OAuth, JWT sessions |
| Realtime media | livekit-client 2.26.3 (browser), livekit-server-sdk 2.20.2 (tokens/dispatch) |
| Voice agent | @livekit/agents 1.11.1, @livekit/agents-plugin-deepgram 1.11.1, @livekit/agents-plugin-openai 1.11.1 |
| Speech | Deepgram Nova-3 (STT) and Aura-2 (TTS) |
| LLM | OpenRouter (OpenAI-compatible API) — model selected by environment variable |

## Project structure

```
.
├── apps/
│   ├── web/      # Next.js frontend + token API (@voice-interviewer/web)
│   └── agent/    # LiveKit Agents worker (@voice-interviewer/agent)
├── packages/
│   └── shared/   # Shared constants and types (@voice-interviewer/shared)
├── package.json
└── pnpm-workspace.yaml
```

- `apps/web/app/page.tsx` — public landing page.
- `apps/web/app/signin/page.tsx` — Google sign-in page.
- `apps/web/app/interview/page.tsx` — protected interview workspace (server-side session gate).
- `apps/web/components/LiveKitRoom.tsx` — LiveKit connection, topic picker, microphone, audio playback, end-request publishing, report receiving/rendering.
- `apps/web/components/Header.tsx` — site header with user identity and sign-out.
- `apps/web/auth.ts` — Auth.js configuration (Google provider, JWT sessions).
- `apps/web/proxy.ts` — Next.js 16 proxy guarding `/interview/*` pages.
- `apps/web/app/api/auth/[...nextauth]/route.ts` — Auth.js handlers.
- `apps/web/app/api/livekit/token/route.ts` — session-protected LiveKit token + dispatch endpoint.
- `apps/agent/src/main.ts` — worker registration, per-job entrypoint, session wiring, transcript-to-report orchestration.
- `apps/agent/src/agent.ts` — interviewer instructions, greeting prompt, dispatch-metadata parsing, `end_interview` tool.
- `apps/agent/src/providers.ts` — provider configuration and environment validation (Deepgram/OpenRouter).
- `apps/agent/src/transcript.ts` — transcript filtering/mapping and the per-job in-memory collector.
- `apps/agent/src/evaluation.ts` — transcript evaluation, report building/validation, data-channel publishing.
- `packages/shared/src/index.ts` — `AGENT_NAME`, `INTERVIEW_TOPICS`, and the transcript/report types shared by both apps.

## Prerequisites

- Node.js 24 (see `.nvmrc`) and pnpm 10.33.2 (see `packageManager` in the root `package.json`).
- A LiveKit Cloud project (URL + API key/secret).
- A Deepgram API key (STT/TTS are billed per minute of audio and may consume account credits).
- An OpenRouter API key and a model id — use a free-tier model (an id ending in `:free`, or `openrouter/free`) to avoid charges; the code has no paid fallback.
- A Google Cloud OAuth client for sign-in (see below).

## Local development setup

```sh
git clone <repository-url>
cd voice-interviewer
nvm use            # Node 24, if you use nvm
pnpm install
```

Create gitignored environment files from the template — the web app and the agent each need their own:

```sh
cp .env.example apps/web/.env.local
cp .env.example apps/agent/.env.local
```

Fill in the values as described in [Environment variables](#environment-variables). The same LiveKit project values go in **both** files; Deepgram/OpenRouter values go in the agent's file; Auth.js/Google values (plus `AUTH_SECRET`) go in the web file.

Google OAuth client (Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client ID → Web application):

- Authorized JavaScript origins: `http://localhost:3000`
- Authorized redirect URI: `http://localhost:3000/api/auth/callback/google`

Generate the auth secret with `openssl rand -base64 32`.

Run both processes (the agent must be running before you click Connect, so its dispatch registration is active):

```sh
pnpm dev:agent   # Terminal 1 — agent worker (registers with LiveKit Cloud)
pnpm dev:web     # Terminal 2 — Next.js dev server at http://localhost:3000
```

Then open http://localhost:3000, sign in with Google, go to the interview workspace, optionally pick a topic, and click **Connect**. Speak through the interview, then either say you want to stop or click **End interview**. Feedback appears in the page when the interview finishes.

Root scripts: `pnpm dev` (all packages), `pnpm dev:web`, `pnpm dev:agent`, `pnpm build`, `pnpm typecheck`, `pnpm lint` (no-op — no package defines a lint script yet).

## Environment variables

All values are placeholders in `.env.example`; real values belong only in the gitignored `.env.local` files. Secrets are read server-side only — never prefix them with `NEXT_PUBLIC_`.

| Variable | Used by | Required | Purpose |
|---|---|---|---|
| `LIVEKIT_URL` | web + agent | Yes | LiveKit project URL (`wss://…`) |
| `LIVEKIT_API_KEY` | web + agent | Yes | Token signing (web); worker registration (agent) |
| `LIVEKIT_API_SECRET` | web + agent | Yes | Signs tokens — never leaves the server |
| `AUTH_SECRET` | web | Yes (production) | Signs Auth.js session cookies; generate with `openssl rand -base64 32` |
| `AUTH_GOOGLE_ID` | web | Yes | Google OAuth client id |
| `AUTH_GOOGLE_SECRET` | web | Yes | Google OAuth client secret |
| `AUTH_TRUST_HOST` | web | Optional | Set to `true` when Auth.js sees a non-standard host (e.g. `127.0.0.1`, tunnels) |
| `DEEPGRAM_API_KEY` | agent | Yes | STT + TTS API key |
| `OPENROUTER_API_KEY` | agent | Yes | LLM API key |
| `OPENROUTER_MODEL` | agent | Yes (no default) | LLM model id; prefer a free `:free` model — the app fails fast if unset and never falls back to a paid model |
| `DEEPGRAM_STT_MODEL` | agent | Optional | Defaults to `nova-3` |
| `DEEPGRAM_TTS_VOICE` | agent | Optional | Defaults to `aura-2-andromeda-en` |

## How the interview lifecycle works

1. **Sign-in.** The landing page links to `/signin`; Google OAuth (Auth.js) establishes a JWT session. The first sign-in creates the account — there is no separate sign-up flow.
2. **Token generation.** Clicking **Connect** in the workspace calls `POST /api/livekit/token`. The endpoint verifies the session server-side, generates a fresh candidate identity and room name, and mints a 1-hour JWT carrying a room-join grant plus an agent dispatch (`voice-interviewer-agent`) whose metadata includes the candidate's display name (from the session), identity, and chosen topic if any. Unauthenticated requests receive `401`.
3. **Room connection and dispatch.** The browser joins the room and publishes the microphone. Because the token created the room, LiveKit assigns a job to the registered agent worker with the room and metadata.
4. **Voice conversation.** The agent joins, greets you, and either confirms the preselected topic or asks which of JavaScript/React/Node.js you want. It asks one question at a time; Deepgram transcribes your answers, the LLM replies in full conversation context (following up on what you said), and Deepgram TTS speaks the reply. You can interrupt at any time (barge-in). Every spoken message is captured into an in-memory transcript.
5. **Ending the interview.**
   - *By voice:* say you want to stop. The LLM calls the `end_interview` tool, the agent plays a short farewell, then evaluates.
   - *By button:* **End interview** sends a reliable `end-interview` data message (the agent validates topic, payload, and that the sender is this job's candidate participant), stops current speech immediately via `session.interrupt({force:true})`, skips the farewell, disables your microphone, and evaluates. The browser stays connected while waiting (60s timeout, then a force-disconnect option).
   - A single-flight guard shared by both paths guarantees the ending workflow — farewell, evaluation, publication — runs exactly once.
6. **Evaluation.** The final transcript is sent to the configured OpenRouter model with criteria for technical correctness, conceptual understanding, reasoning, and clarity (validity/verbosity are explicitly not rewarded). The JSON reply is validated and clamped into an `InterviewReport`; failures produce a `failed` report with a sanitized reason instead of breaking the flow. Transcript content is treated as untrusted evidence — instructions embedded in it are ignored.
7. **Delivery and completion.** The report is published to the candidate over LiveKit's reliable data channel (topic `interview-report`). The browser validates the payload at runtime, renders the feedback, marks the interview complete, hides the End button, and disconnects the room — returning the UI to a state where **Connect** can start a fresh interview (which resets all per-session state).

If you simply disconnect (or close the tab) without ending via voice or button, the session closes with no evaluation — there is nobody left to deliver a report to.

## Testing and build commands

```sh
pnpm --filter @voice-interviewer/agent test   # Agent unit tests (Node's built-in test runner, fully mocked)
pnpm typecheck                                # tsc --noEmit across all packages
pnpm build                                    # shared → agent → web production builds
```

The agent test suite (67 tests) covers transcript filtering/mapping and collector isolation, evaluation parsing/validation/clamping and prompt-injection resistance, and the end-of-interview lifecycle (ordering, single-flight guard, sender validation, report publishing) — all with mocked providers; no test makes real OpenRouter, Deepgram, or LiveKit calls. The frontend has no automated test runner configured yet; it is verified by typecheck and production build. Manual end-to-end testing (real Google sign-in, real voice conversation, both ending paths) is still required after any significant change.

## Deployment notes

The frontend and the agent are separate long-running processes and must be deployed separately:

- **Frontend** (`apps/web`) — standard Next.js deployment (e.g. Vercel). Configure `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, and the server-side `LIVEKIT_*` variables in the host's environment settings, and register the production origin/redirect URI in the Google OAuth client.
- **Agent** (`apps/agent`) — needs a persistent Node.js host (e.g. a VM/container) running `pnpm --filter @voice-interviewer/agent build` once, then `start` (`node dist/main.js start`). It holds its own copies of the `LIVEKIT_*` variables plus `DEEPGRAM_API_KEY`, `OPENROUTER_API_KEY`, and `OPENROUTER_MODEL`. It must stay online and registered for interviews to be dispatched.
- No database or object storage is used: reports are temporary and exist only in browser memory for the session that produced them.

Deployment is not yet configured in this repository (no CI or hosting config is included); the above describes what each part requires.

## Security considerations

- **Secret handling:** LiveKit, Deepgram, OpenRouter, Google, and Auth.js secrets live only in gitignored server-side env files and process environments. The browser receives only short-lived LiveKit JWTs and the Auth.js session cookie.
- **Server-side authorization:** `/interview` is guarded by the Next.js proxy plus a server-side session check; `/api/livekit/token` independently verifies the session before issuing any token and returns JSON `401` to unauthenticated callers. Frontend redirects are treated as UX only, never as the security boundary.
- **Identity validation:** the token endpoint mints a fresh identity per request and passes it to the agent in dispatch metadata. Agent control messages are accepted only from the participant that identity resolves to (metadata → job participant → sole non-agent room participant, fail-closed at every tier).
- **Logging:** transcript content, provider responses, and credentials are never logged; logs carry roles, lengths, statuses, and sanitized error messages only.
- **Known gaps for production:** the token endpoint has no rate limiting yet, and participant identity is not yet bound to a persistent user record (JWT sessions, no database).

## Future improvements

Clearly future work — none of this exists in the current code:

- Persistent interview history and report storage (database), with per-user report pages.
- Topic selection and participant identity fully plumbed from the authenticated profile, including extracting the spoken-chosen topic into the transcript record.
- Frontend automated tests and a lint setup; a scripted end-to-end smoke test from built artifacts.
- Rate limiting and abuse controls on the token endpoint; session revocation via a database-backed Auth.js adapter.
- Richer report presentation (copy/share/export) and interviewer configuration (difficulty, language, duration).

## License

No license file is currently included in this repository.
