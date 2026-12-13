<div align="center">

<img src="app/assets/images/icon.png" width="96" alt="CareKagaz logo">

# CareKagaz

**Ghar ke kaagaz, sabki sehat, ek jagah.**
A family document vault for Indian households, read and organised by AI.

[**Open the web app →**](https://carekagaz.expo.app)

![Expo](https://img.shields.io/badge/Expo-React%20Native-000?logo=expo) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white) ![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white) ![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?logo=supabase&logoColor=white) ![Gemini](https://img.shields.io/badge/Google%20Gemini-8E75B2?logo=googlegemini&logoColor=white)

Designed and built by **[Uday Chhirolya](https://github.com/UdayChhirolya)**

</div>

---

## Demo

<a href="media/carekagaz-demo.mp4"><img src="media/carekagaz-demo-cover.jpg" width="270" alt="CareKagaz demo video: tap to play"></a>

[▶ Watch the demo (1 min)](media/carekagaz-demo.mp4)

## The problem

Indian families keep bills, warranties, insurance policies, IDs, property papers and lab reports in plastic folders, cupboards and WhatsApp chats. When something is needed, nobody can find it, and renewals are missed.

CareKagaz keeps every document and health record of the family in one place. Photograph or upload a paper, and AI reads it, files it in the right category and under the right family member, and reminds you before it expires. One codebase runs on Android, iOS and the web.

## Try it

| Where | Link |
|---|---|
| Web app | https://carekagaz.expo.app |
| Android | Google Play closed testing (v1.0.0) |
| API docs | https://carekagaz-api.onrender.com/docs (free server, the first request can take a minute to wake up) |

## Features

| Area | What it does |
|---|---|
| Add documents | Camera, gallery, PDF, several pages as one PDF, many documents at once, links from Google Drive / Dropbox, files shared from other apps. Works offline: uploads wait and go when the internet is back. |
| AI reading | Gemini reads the document (English, Hindi and other Indian languages): title, category, dates, amount, summary, lab values, medicines, full text and search words. Aadhaar and PAN numbers are masked. Duplicates are flagged. |
| Notes | Type or speak something to keep ("FD in SBI, matures 5 March"). AI files it, fills the emergency card if it fits, and sets a reminder if asked. Notes and documents can carry up to 10 photos and videos. |
| Ask | Ask in words or by voice, in Hindi, English or Hinglish ("When does the car insurance end?"). Answers cite the documents they come from. Offline, it answers from the saved list. |
| Reminders | Before a document ends, or on any date: phone notifications and email. Home-screen widget on Android. |
| Family | Documents per family member, an emergency card (blood group, allergies, medicines, contacts), and family access: share your whole vault with someone's Google account with view / add & edit / delete rights. An activity log shows what they did. |
| Sharing | A link to one document that expires, optionally protected by a 4-digit PIN. |
| Safety | Files and private text encrypted at rest (AES-256-GCM, one key per family), security PIN on the website, fingerprint lock on the phone, one device signed in at a time, Recently deleted for 30 days, full download as ZIP, delete my account (confirmed with a code sent by email). |
| Languages | English, Hindi and Hinglish screens. |

## Tech stack

- **App:** Expo / React Native, TypeScript, Expo Router (Android, iOS and web from one codebase)
- **Backend:** Python, FastAPI, hosted on Render
- **Database and storage:** Supabase (Postgres with row level security, Storage)
- **AI:** Google Gemini for reading documents, answers and voice
- **Email:** Google Apps Script for reminders and one-time codes
- **CI:** GitHub Actions runs the backend tests and the app type check on every push

How it is built in detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

## Project structure

```
carekagaz/
├── app/                    Expo (React Native + TypeScript): Android, iOS, web
│   ├── app/                screens (Expo Router: one file per screen)
│   ├── components/         shared UI (buttons, cards, PIN pad, media gallery…)
│   ├── lib/                logic: API calls, offline storage, reminders, voice…
│   │                       (*.native.ts = phone version, *.ts = website version)
│   ├── theme/              colours, type sizes, spacing
│   └── widget/             Android home-screen widget
├── backend/                FastAPI (Python)
│   ├── app/main.py         every API route
│   ├── app/store.py        database and file storage (Supabase)
│   ├── app/crypto.py       encryption at rest
│   ├── app/access.py       family access rights
│   ├── app/activity.py     activity log
│   ├── app/security.py     PINs and one-time email codes
│   ├── app/mail.py         sends one email right away (through Apps Script)
│   ├── app/ratelimit.py    limit on AI requests
│   ├── app/ai/             Gemini: reading documents, answers, voice
│   └── tests/              automated tests (pytest)
├── supabase/               database schema and migrations
├── scripts/reminders.gs    Google Apps Script: reminder emails and one-time codes
└── docs/ARCHITECTURE.md    design, data model, API and security
```

## Run it on your computer

Backend:

```bash
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp .env.example .env        # fill in the keys (see the comments in the file)
.venv/bin/uvicorn app.main:app --reload --port 8000
```

App:

```bash
cd app && npm install
npx expo start --web        # or press "a" for Android
```

## Tests

```bash
cd backend && .venv/bin/python -m pytest -q     # API tests
cd app && npx tsc --noEmit                      # type check
```

GitHub runs both on every push (`.github/workflows/tests.yml`).

## Deploy

- **Backend:** push to `main`; Render rebuilds it from `render.yaml`. Keys are set in Render → Environment, never in the code.
- **Website:** `cd app && npx expo export -p web && npx eas-cli deploy --prod`
- **Android app:** `npx eas-cli build -p android --profile preview` (or `--local`)

## Security

- No keys live in this repository. Every secret (Gemini key, Supabase service key, encryption key, cron secret) is set on the server as an environment variable; see `backend/.env.example` for the names.
- The app only carries the Supabase *publishable* key, which is meant to be public. The database tables have row level security on and no public policies, so all data goes through the backend.
- Files and private text are encrypted with AES-256-GCM before they are stored.

## Author

**Uday Chhirolya**, B.Tech Computer Science, GL Bajaj Institute of Technology & Management, Greater Noida
GitHub: [@UdayChhirolya](https://github.com/UdayChhirolya)

© 2026 Uday Chhirolya. All rights reserved. The code is shared here to show the work; please ask before reusing it.
