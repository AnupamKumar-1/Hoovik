## 🆕 What PR #96 introduced

**feat: add Firebase AI Logic hybrid inference for meeting summaries and Q&A** ([#96](https://github.com/AnupamKumar-1/Hoovik/pull/96)) — 203 files changed, +24,064 / −3,344.

AI summaries and "Ask this meeting" no longer run on the Hoovik server. They now run **in the browser** with Firebase AI Logic hybrid inference: on-device (Gemma in Chrome) when possible, and in the cloud (Google Gemini) only under the privacy policy the person chose.

**AI moved from the server to the browser**
- Summaries are generated client-side (`frontend/src/ai/services/`) and the server only stores the finished result.
- "Ask this meeting" is now on-device RAG: the transcript is split into passages in the browser, the model picks the relevant ones, an answer is written from them, and every quote is verified against the transcript. Chat history lives in the browser's IndexedDB.
- NLP-vs-live emotion discrepancies are found by local rules (`discrepancy.js`); live emotion readings never leave the browser.
- The server no longer calls any AI provider: Groq, Nomic and BullMQ are gone.

**Privacy controls**
- Four policies: *Local only*, *Local, ask before cloud* (default), *Local, fall back to cloud*, and *Cloud*. A single policy gate approves every model call, and the source that actually ran is audited afterwards.
- Cloud runs send redacted text only (emails, links, amounts, phone numbers, ids, names), shown in a consent dialog with a redaction preview. If redaction fails, the run is refused.
- A transcript can be marked **confidential** (`privacy` field, `PATCH /api/v1/transcripts/:id/privacy`); a cloud run is then never offered for it.
- A **privacy receipt** (network witness) records which destinations a run contacted, and a provenance badge shows whether a result was made on-device or in the cloud.
- A rule-based sensitivity estimate preselects *Local only* for highly sensitive transcripts.

**Output quality**
- Validator that grounds action-item owners and deadlines in the transcript, plus evidence quotes with click-to-jump to the matching moment.
- Golden test meetings and a metrics table with CSV export.

**Public demo**
- New `/demo` page (no sign-in): sample transcripts or pasted text, the same summary flow, live metrics. A stale login token no longer redirects visitors away from it.

**Backend**
- Removed `POST /api/v1/transcripts/:id/summary`, all of `/api/v1/rag`, the RAG controller, service, routes and models, the `bullmq` dependency, and `GROQ_API_KEY`, `NOMIC_API_KEY` and `AI_SUMMARY_RATE_LIMIT_*`.
- Added `PATCH /api/v1/transcripts/:id/summary`, which sanitises the browser-made summary and requires provenance, rate-limited by `CLIENT_SUMMARY_RATE_LIMIT_MAX` (default 30 per hour), and `PATCH /api/v1/transcripts/:id/privacy`.
- Guard tests fail if a server-side AI provider path is reintroduced.

**Frontend and CI**
- New `firebase` dependency, lazily initialised and optional: with no `VITE_FIREBASE_*` variables the app builds and works and the AI features show a "not set up" notice. Firebase App Check is supported (reCAPTCHA, or a debug token on localhost only).
- Large new vitest suite with coverage thresholds. CI now runs the frontend tests with coverage, builds with no Firebase variables set, and also runs on `feat/**` pushes.

---

<div align="center">

<br/>

<img src="docs/hoovik-header.svg" width="900" alt="Hoovik — Video meetings that think. In real time." />

<br/><br/>

<p align="center">
  <a href="https://github.com/AnupamKumar-1/Hoovik/stargazers"><img src="https://img.shields.io/github/stars/AnupamKumar-1/Hoovik?style=for-the-badge&logo=github&color=7F77DD&logoColor=white" alt="Stars" /></a>
  &nbsp;
  <a href="https://github.com/AnupamKumar-1/Hoovik/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/AnupamKumar-1/Hoovik/ci.yml?style=for-the-badge&label=CI" alt="CI" /></a>
  &nbsp;
  <a href="https://firebase.google.com/docs/ai-logic"><img src="https://img.shields.io/badge/Firebase-AI_Logic-FFCA28?style=for-the-badge&logo=firebase&logoColor=black" alt="Firebase AI Logic" /></a>
  &nbsp;
  <a href="https://cloud.google.com/"><img src="https://img.shields.io/badge/Google_Cloud-Hosted-4285F4?style=for-the-badge&logo=googlecloud&logoColor=white" alt="Google Cloud" /></a>
  &nbsp;
  <img src="https://img.shields.io/badge/License-MIT-534AB7?style=for-the-badge" />
  &nbsp;
  <img src="https://img.shields.io/badge/PRs-Welcome-1D9E75?style=for-the-badge" />

</p>

<p align="center">
  <img src="https://img.shields.io/badge/WebRTC-P2P_Video-FF6B35?style=for-the-badge&logo=webrtc&logoColor=white" />
  &nbsp;
  <img src="https://img.shields.io/badge/Emotion_AI-Real--Time_Inference-7C3AED?style=for-the-badge&logo=pytorch&logoColor=white" />
  &nbsp;
  <img src="https://img.shields.io/badge/Transcription-Whisper_+_LLM-0EA5E9?style=for-the-badge&logo=openai&logoColor=white" />
  &nbsp;
  <img src="https://img.shields.io/badge/RAG_Q%26A-On--device-10B981?style=for-the-badge" />
</p>

<br/>

> **If Hoovik has been useful, please give it a ⭐ — it takes 2 seconds and means the world.**

<br/>

<a href="https://hoovik.onrender.com">
  <img src="https://img.shields.io/badge/Live_Demo-hoovik.onrender.com-000000?style=for-the-badge&logo=render&logoColor=white" alt="Live Demo" />
</a>

<br/><br/>

<a href="https://www.youtube.com/watch?v=DeuQzzWfdU4">
  <img src="https://img.youtube.com/vi/DeuQzzWfdU4/maxresdefault.jpg" alt="Hoovik demo video: watch on YouTube" width="900" />
</a>

<sub>▶ <a href="https://www.youtube.com/watch?v=DeuQzzWfdU4">Watch the demo on YouTube</a></sub>

</div>


---

## ✨ What Makes Hoovik Different

Most video tools record a meeting and leave you with a wall of audio. Hoovik goes further — every meeting is automatically transcribed, each speaker's emotional tone is tracked per segment, and an LLM generates a structured summary with a **discrepancy report** that flags where what someone *said* didn't match how they *felt*.

<br/>

<div align="center">

| Feature | Details |
|---|---|
| 🎥 **P2P Video & Audio** | WebRTC — streams never touch the backend |
| 😮 **Live Emotion AI** | Facial landmarks + audio → ~300–500 ms P50 latency |
| 📝 **Auto Transcription** | Whisper ASR per speaker, delivered post-meeting |
| 🤖 **AI Meeting Summary** | Made in the browser with Firebase AI Logic — on this device when Chrome allows, in the cloud (Google Gemini) only with approval — plus NLP-vs-live emotion discrepancy detection on-device |
| 🔍 **Ask this meeting** | Questions answered in the browser: the transcript is split into passages on the device, the on-device model picks the ones worth reading, and Firebase AI Logic (on-device Gemma in Chrome, or the cloud only with your approval and after redaction) writes an answer with quotes checked against the transcript. Chat history stays in this browser |
| ⚡ **Distributed Backend** | 3 pm2 processes unified by Redis pub/sub |
| 🔒 **Auth & Rate Limiting** | JWT + refresh rotation, Redis Lua locks, account lockout |

</div>

---

## 🔬 Flagship Services

> the Emotion Service runs **live during the meeting**, the Transcript Service runs **after it ends**.

<br/>

<!-- ═══════════════════════════════════════════════════════
     PANEL 1 — EMOTION SERVICE   (open by default)
════════════════════════════════════════════════════════ -->

<details open>
<summary><strong>😮 Real-Time Emotion Service — live inference during your meeting</strong></summary>

<br/>

Per-participant multimodal emotion pipeline running at **~300–500 ms P50 latency** (load-tested with 10 concurrent participants, 2026-05-07).

### How it works

```
Video frame (JPEG)          Audio chunk (Float32 PCM)
        │                              │
        ▼                              ▼
MediaPipe face landmarks         Wav2Vec2 embedding
(136 landmarks + 51 blendshapes  (audeering/wav2vec2-large-
 + head pose)                     robust-12-ft-emotion-msp-dim)
        │                              │
        └──────────────┬───────────────┘
                       ▼
              Z-score normalisation
               (norm_stats.npz)
                  │           │
                  ▼           ▼
           Ensemble        Anomaly detection
      (EmotionTransformer  (per-modality IsolationForest
         + XGBoost,         + PCA; flags suspect cycles)
       temp-calibrated)
                  │           │
                  └─────┬─────┘
                        ▼
               EMA smoothing (α=0.65, TTL=2 s)
                        ▼
              emotion.result → frontend overlay
```

### What you get — live, during the call

- **Per-participant emotion overlay** — updated every ~300–500 ms directly in the video UI
- **Modality fallback** — gracefully degrades: `both → audio_only → video_only` if a modality drops
- **Anomaly flagging** — IsolationForest + PCA detects and suppresses suspect inference cycles
- **Live stats dashboard** — `GET /stats` (browser) and `GET /stats/json` expose P50 / P90 / P95 per modality + active participant count
- **Backpressure** — server throttles clients automatically when face queue depth hits 3

### Socket.IO events

| Event | Direction | Payload |
|---|---|---|
| `emotion.frame` | Frontend → Service | `{ meetingId, participantId, buffer: Uint8Array }` — JPEG frame |
| `audio_chunk` | Frontend → Service | `Uint8Array` — 1600-sample Float32 PCM at 16 kHz |
| `participant.media_state` | Frontend → Service | `{ participantId, micEnabled, cameraEnabled }` — immediate modality update on mic/cam toggle |
| `emotion.result` | Service → Frontend | `{ participantId, result: { emotion, confidence, modality, anomaly } }` |
| `server.status` | Service → Frontend | `{ targetFps, modalityStaleSec }` — server capability negotiation |
| `backpressure` | Service → Frontend | `{ suggestedFps }` — server requests reduced capture rate |
| `emotion.error` | Service → Frontend | `{ code }` — inference or auth error for a participant |

### Model stack

| Layer | Model / Library |
|---|---|
| Face landmarks | MediaPipe (136 landmarks + 51 blendshapes + head pose) |
| Audio embedding | `audeering/wav2vec2-large-robust-12-ft-emotion-msp-dim` |
| Fusion classifier | Custom `EmotionTransformer` (PyTorch) + XGBoost (temp-calibrated) |
| Anomaly filter | Per-modality IsolationForest + PCA |
| Smoothing | EMA α=0.65, TTL=2 s |

### Health endpoints

```http
GET /health   → 200 OK if all models loaded
GET /ready    → 200 OK if service is accepting connections
GET /stats    → live performance dashboard (browser)
GET /stats/json → machine-readable P50/P90/P95 + participant count
```

</details>

<br/>

<!-- ═══════════════════════════════════════════════════════
     PANEL 2 — TRANSCRIPT SERVICE   (collapsed by default)
════════════════════════════════════════════════════════ -->

<details>
<summary><strong>📝 Transcript Service — AI summaries & insights delivered post-meeting</strong></summary>

<br/>

Hoovik's post-meeting pipeline — every meeting is automatically transcribed, per-segment emotion is classified, and the browser generates a structured summary (Firebase AI Logic: on-device, or Gemini in the cloud with approval) with a **discrepancy report** that flags where what someone *said* didn't match how they *felt*.

### How it works

```
Meeting ends
    │
    ▼
Browser uploads audio blob(s) → Transcript Service (HTTP multipart)
    │
    ▼  HTTP 202 returned immediately; pipeline runs in background
    ▼
ffmpeg → mono 16 kHz WAV
    │
    ▼
Whisper (small) transcribes → raw segments
    │
    ▼
Consecutive segments merged (gap ≤ 2 s, ≤ 60 words)
    │
    ▼
DistilRoBERTa classifies emotion per segment
    │
    ▼
Cross-speaker segments merged + sorted by timestamp
    │
    ▼
build_intelligent_summary() → summary, key points, emotion distribution,
                               top topics, per-speaker stats, WPM
    │
    ▼
HTTP POST callback → Backend (3 retries: 5 s → 15 s → 30 s on network/5xx)
    │
    ▼
Backend stores transcript + metadata in MongoDB
    │
    ▼
Browser (transcript viewer) runs Firebase AI Logic under the chosen privacy policy
    │
    ▼
Local rules compare each speaker's live facial/audio emotion with the speech emotion
    → structured summary + `discrepancies[]` array
    │
    ▼
PATCH /api/v1/transcripts/:id/summary  (saves the finished summary with its provenance)
```

### What you get — after every meeting

- **Full transcript** — timestamped, speaker-attributed segments
- **Per-segment emotion** — what the speaker's tone was at each moment (DistilRoBERTa)
- **AI Summary** — structured LLM-generated recap of the whole meeting
- **Discrepancy Report** — segments where a speaker's detected live emotion contradicted their spoken sentiment (e.g. saying "that's fine" with stressed vocal tone and a tense facial expression)

### Pipeline entry point

```http
POST /process_meeting
Content-Type: multipart/form-data

audio_files[]: <blob>        # one file per speaker
meeting_code: "ABC123"
speaker_map: {"alice": "Alice"}   # filename-base → display name
x-host-secret: <secret>
x-user-token: <jwt>          # optional
```

Returns `HTTP 202` immediately. Processing happens in the background.

### AI Summary API

The server no longer generates summaries. The browser makes the summary (see `docs/hybrid-architecture.md`) and saves it:

```http
PATCH /api/v1/transcripts/:id/summary
Content-Type: application/json

{ "aiSummary": { ...summary..., "provenance": { "source": "on-device" | "cloud", ... } } }
```

The stored summary looks like this (field names abbreviated):

```json
{
  "summary": "...",
  "key_points": ["..."],
  "discrepancies": [
    {
      "speaker": "Alice",
      "segment": "That timeline works for me.",
      "nlp_emotion": "positive",
      "live_emotion": "stressed"
    }
  ],
  "insights": {
    "dominant_emotion": "neutral",
    "emotion_distribution": { "neutral": 60, "joy": 25, "anger": 15 },
    "speaker_stats": {
      "Alice": { "turns": 12, "dominant_emotion": "neutral", "word_count": 342 }
    },
    "top_topics": ["deadline", "budget", "Q3"],
    "speaking_pace_wpm": 148
  }
}
```

> **Note:** After the meeting ends, the frontend polls for transcript availability using exponential backoff — delays of 5 s → 10 s → 20 s → 40 s (±20% jitter), then repeating at 40-second intervals up to a 10-minute wall clock cap. No fixed polling interval or fixed attempt count is used. Saving a summary is rate-limited per user (`CLIENT_SUMMARY_RATE_LIMIT_MAX`, default 30 per hour).

### Retry & delivery guarantees

| Scenario | Behaviour |
|---|---|
| Network error or 5xx from backend | Retried at 5 s → 15 s → 30 s (3 attempts) |
| 4xx from backend | Not retried — logged and dropped |
| Empty merged-segment result | No callback sent (silent skip) |
| `timeout=None` on POST | Hung backend blocks thread indefinitely — known limitation |

</details>

---

## 🏗 Architecture

<details>
<summary><strong>System diagram</strong></summary>

```mermaid
graph TD
    Browser["Browser (React SPA)"]

    subgraph Backend ["Backend — Node.js (pm2: ports 8000–8002)"]
        SIO_B["Socket.IO · signalling · chat · room state"]
        REST["REST API · /api/v1/..."]
    end

    subgraph EmotionSvc ["Emotion Service — Python (port 5002)"]
        SIO_E["Socket.IO · per-participant inference"]
    end

    subgraph TranscriptSvc ["Transcript Service — Python (port 5001)"]
        HTTP_T["POST /process_meeting → HTTP 202"]
    end

    subgraph Persistence
        Mongo[("MongoDB")]
        Redis[("Redis · ephemeral + locks + pub/sub")]
    end

    Browser -- "WebRTC (peer-to-peer)" --> Browser
    Browser -- "Socket.IO" --> SIO_B
    Browser -- "REST" --> REST
    Browser -- "Socket.IO" --> SIO_E
    Browser -- "HTTP multipart" --> HTTP_T

    SIO_B --> Redis
    REST --> Mongo & Redis
    SIO_B --> Mongo
    HTTP_T -- "HTTP POST callback" --> REST
    Redis -- "pub/sub adapter" --> SIO_B
```

</details>

<details>
<summary><strong>Deployment topology</strong></summary>

```mermaid
graph TD
    FE["Frontend SPA (static / CDN)"]
    LB["Reverse Proxy — sticky sessions required"]

    subgraph PM2 ["Backend — pm2"]
        B0["hoovik-backend-8000"]
        B1["hoovik-backend-8001"]
        B2["hoovik-backend-8002"]
    end

    subgraph Python ["Python Services — uvicorn"]
        ES["Emotion Service :5002"]
        TS["Transcript Service :5001"]
    end

    subgraph Data
        Mongo[("MongoDB")]
        Redis[("Redis")]
    end

    FE --> LB --> B0 & B1 & B2
    FE --> ES
    FE --> TS
    B0 & B1 & B2 --> Mongo & Redis
    Redis -- "pub/sub" --> B0 & B1 & B2
    TS -- "HTTP callback" --> LB
```

</details>

### State map

| Store | What lives there |
|---|---|
| **MongoDB** | Users, rooms, meetings, chat history (cap: 500), transcripts, AI summaries |
| **Redis** | Participant maps, socket-ID arrays, join locks, rate limit counters, account lock flags, TTL caches |
| **In-process — Backend** | Nothing — all room state is in Redis |
| **In-process — Emotion Service** | Embedding buffers, EMA state, pump coroutine handles |
| **Browser localStorage** | JWT, `host:<code>` secret, emotion data for AI summary |

---

## 🔧 Key Technical Highlights

| Area | What was built |
|---|---|
| **WebRTC signalling** | SDP/ICE relay over Socket.IO; Redis adapter fans events across 3 pm2 processes; distributed join lock (`SET NX PX 10000` + Lua CAS) serialises concurrent joins |
| **Multimodal emotion inference** | MediaPipe (136 landmarks + blendshapes + head pose) + Wav2Vec2 → `EmotionTransformer` + XGBoost (temp-calibrated) + per-modality IsolationForest anomaly detection → EMA (α=0.65); graceful `both/audio_only/video_only` modality fallback; ~300–500 ms P50 |
| **Browser media pipeline** | `AudioWorklet` + `AnalyserNode` for RMS-gated noise detection; `MediaRecorder` per participant; SSRC-based active speaker with RMS fallback |
| **Async transcript pipeline** | HTTP 202 immediately; background: ffmpeg → Whisper (`small`) → segment merging → DistilRoBERTa per-segment emotion → `build_intelligent_summary` → HTTP POST callback (3 retries: 5 s → 15 s → 30 s on network/5xx; 4xx not retried) |
| **Multi-process backend** | 3 pm2 instances via `@socket.io/redis-adapter`; participant map as Redis Hash (`HSET`/`HDEL` per event); no in-process room state |
| **Auth & rate limiting** | JWT + HttpOnly refresh token rotation; Redis Lua INCR+EXPIRE per-IP and per-username; account lockout after 10 failed logins (900 s TTL); uniform `401` prevents username enumeration |
| **AI summary** | Made in the browser with Firebase AI Logic under a privacy policy (`frontend/src/ai/services/`); live emotion readings stay in the browser and are compared with speech emotion by local rules (`discrepancy.js`); the server only stores the finished summary (`PATCH /:id/summary`, sanitised, provenance required) and enforces the confidential setting |
| **Ask this meeting** | Transcript chunked in the browser (`prepare.js` boundaries) → the model reads a short excerpt of every passage and names the ones that matter (batched for long meetings) → Firebase AI Logic answer from the full text of up to 5 picked passages (on-device preferred; cloud only with consent, after redaction) → every quote verified against the transcript. No Hoovik server call, no Groq, no Nomic. See [`docs/hybrid-rag-notes.md`](docs/hybrid-rag-notes.md) |
| **Redis test suite** | 25 tests covering distributed cache, locks, rate limiting, pub/sub, batch ops, reconnection recovery; CI runs 20 via `npm run test:redis:ci` |

---

## 🚀 Services

| Service | Runtime | Hosted on | Role |
|---|---|---|---|
| **Frontend** | React SPA | Render | UI, WebRTC, emotion capture, chat, transcript viewer |
| **Backend** | Node.js / Express + Socket.IO | Render | Signalling, auth, room management, transcript storage |
| **Emotion Service** | Python / FastAPI + Socket.IO | Google Cloud | Real-time multimodal emotion inference |
| **Transcript Service** | Python / FastAPI | Google Cloud | Post-meeting ASR, per-segment emotion, callback delivery |

### Transports

| Transport | Between | Purpose |
|---|---|---|
| WebRTC | Browser ↔ Browser | Live audio/video — never proxied |
| Socket.IO / WS | Frontend ↔ Backend | SDP/ICE relay, chat, participant state, transcript-request notifications (`transcript-request-received`, `transcript-request-update`), emotion status relay (`emotion-status`) |
| Socket.IO / WS | Frontend ↔ Emotion Service | `emotion.frame`, `audio_chunk`, `emotion.result` |
| HTTP multipart | Frontend → Transcript Service | Audio blob upload after meeting ends |
| HTTP REST | Frontend ↔ Backend | Auth, rooms, transcripts, transcript-requests, meeting history |

---

## ⚡ Running Locally

### Quick start

```bash
chmod +x dev.sh   # one-time
./dev.sh          # starts all 4 services with colour-coded output
```

| Prefix | Service | Port |
|---|---|---|
| `FRONTEND` | React SPA | `3000` |
| `BACKEND` | Node.js / Express | `8000` |
| `EMOTION` | FastAPI emotion inference | `5002` |
| `TRANSCRIPT` | FastAPI transcription | `5001` |

> Start MongoDB and Redis first. Python venvs must exist at `emotion_service/venv` and `transcript_service/venv` — `dev.sh` invokes them directly via `./emotion_service/venv/bin/python` and `./transcript_service/venv/bin/python`. `Ctrl+C` sends `SIGINT` and kills all child processes cleanly.
>
> **Windows:** `dev.sh` is a bash script. Use WSL2 (recommended), Git Bash, or start each service manually in four separate terminals — see [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) for the PowerShell commands.

### Step by step

**1 — MongoDB + Redis**
```bash
mongod --dbpath /data/db
redis-server
```

**2 — Backend**
```bash
cd backend && npm install
cp .env.example .env             # fill in JWT_SECRET, MONGO_URI etc.
npm run dev                      # single-process dev (nodemon)
npm run prod                     # production: pm2 start ecosystem.config.cjs (3 processes)
```

Redis tests:
```bash
npm run test:redis      # 25 tests (kills + restarts local Redis)
npm run test:redis:ci   # 20 tests (no recovery tests — safe for CI)
```

**3 — Emotion Service**
```bash
cd emotion_service
python3.12 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app:app --host 0.0.0.0 --port 5002 --reload
```
> `models/` must contain `best_modal.pt`, `xgb_model.joblib`, `weights.json`, anomaly detectors, and `embeddings/face_landmarker.task`. The server refuses to start if any model fails to load.

**4 — Transcript Service**
```bash
cd transcript_service
python3.13 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app:app --host 0.0.0.0 --port 5001
```
> `ffmpeg` must be in `PATH` — validated at startup. Whisper + DistilRoBERTa download from HuggingFace on first run. Do **not** use `python app.py` — invoke via `uvicorn app:app` directly. (`dev.sh` runs both the emotion and transcript services with `--reload`.)

**5 — Frontend**
```bash
cd frontend && npm install
npm start        # dev
npm run build    # production
```

---

## 🧩 Engineering Challenges

**1 — Multi-process Socket.IO fan-out** — `@socket.io/redis-adapter` delivers events across all 3 pm2 instances via Redis pub/sub. All room state lives in Redis so any process can serve any client.

**2 — Concurrent join races** — A Redis distributed lock (`SET NX PX 10000`, Lua CAS release) serialises participant state mutations within a 10-second window per room.

**3 — CPU-bound inference without blocking** — The emotion service offloads PyTorch and MediaPipe to a thread-pool executor. Backpressure events throttle the client when the face queue depth hits 3.

**4 — Async transcript delivery with no shared state** — Services share no DB or queue. The transcript service delivers via HTTP POST callback. The frontend polls using exponential backoff (5 s → 10 s → 20 s → 40 s with ±20% jitter, repeating at 40 s up to a 10-minute cap) — fully decoupled.

**5 — Parallel media capture in the browser** — Host simultaneously captures frames for emotion, records audio for transcription, and plays WebRTC video via three independent tap points.

**6 — Reconnect state gap** — Backend reconstructs participant records from Redis on reconnect; the emotion service holds per-participant state in process memory. The two stores are not reconciled — stale buffers may persist after reconnect.

---

## ⚠️ Known Limitations

| Area | Limitation |
|---|---|
| **Inference scaling** | Emotion service in-process state cannot be horizontally scaled without externalising to Redis. Transcript service model singletons have the same constraint. |
| **Transcript delivery** | An empty merged-segment result causes a silent no-callback. A 4xx response from the backend also causes silent loss (only network errors and 5xx are retried). |
| **NODE_API timeout** | `requests.post(..., timeout=None)` — a hung backend blocks the transcript background thread indefinitely across all retry attempts. |
| **Cleanup timer** | `cleanupOldMeetings` runs in all 3 pm2 processes independently every hour — no distributed leader election. |
| **Transcription language** | Whisper hardcoded to `language="en"` — multilingual meetings produce degraded output. |
| **Orchestration** | No unified supervisor across 4 services. Only the emotion service exposes `GET /health` and `GET /ready`. |
| **CORS** | Backend allows `localhost:3000` + one `CLIENT_ORIGIN`. Additional origins require a code change. |
| **Chat history** | Capped at 500 messages — no archival or export. |
| **Inference concurrency** | Shared `asr_model` and `emotion_pipeline` singletons in the transcript service have no explicit locking; thread safety depends on upstream library internals. |

---

## 📦 Dataset

The `EmotionTransformer` + XGBoost ensemble was trained on RAVDESS and CREMA-D datasets with actor-disjoint train/val/test splits (strict speaker-independent evaluation). Hyperparameters were tuned via Optuna separately for the Transformer and XGBoost models.

**Download:** [dataset.npz — Google Drive](https://drive.google.com/file/d/135wYH7DB8_10Jc8g08MfC6Poews_Lkgp/view?usp=sharing)

Place under `emotion_service/extracted_dataset/` before running the training pipeline. Pre-trained model files under `models/` are all that's needed to run the inference server. See [`docs/realTimeEmotionService.md`](docs/realTimeEmotionService.md) for the full training procedure.

---

## 🤝 Contributing

See [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) — covers prerequisites, local setup, env configuration, load testing, and PR checklist.

---

## 📚 Documentation

| File | Contents |
|---|---|
| [`docs/frontend.md`](docs/frontend.md) | Hook architecture, WebRTC lifecycle, emotion pipeline, event contracts, error handling |
| [`docs/backend.md`](docs/backend.md) | Routes, Socket.IO handlers, Redis lock design, pm2 config, API contracts, security |
| [`docs/realTimeEmotionService.md`](docs/realTimeEmotionService.md) | Inference pipeline, model training, configuration schema, performance |
| [`docs/transcript_service.md`](docs/transcript_service.md) | ASR pipeline, segment merging, callback schema, error handling |
| [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) | Setup guide, prerequisites, contribution workflow |

---

## License

MIT — see [LICENSE](LICENSE).

---

<div align="center">

<br/>

**Built something cool with Hoovik? Open a PR — contributions are welcome.**

<br/>

⭐ **Star this repo if it's useful — it helps more people find it.**

<br/><br/>

</div>