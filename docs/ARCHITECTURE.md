# CareKagaz: how it is built

This document explains the design of CareKagaz for the project report: the
parts of the system, how data flows through them, how it is stored and
protected, and how it is tested. The diagrams use Mermaid and render on GitHub.

## 1. Overview

```mermaid
flowchart LR
    subgraph Client["Client: one Expo codebase"]
        A["Android / iOS app"]
        W["Website (carekagaz.expo.app)"]
    end
    subgraph Server["Backend: FastAPI on Render"]
        API["API routes (main.py)"]
        AC["Family access check (access.py)"]
        CR["Encryption (crypto.py)"]
        AI["AI provider (ai/provider.py)"]
    end
    subgraph Supabase
        AUTH["Auth (Google sign-in)"]
        DB[("Postgres: members, documents")]
        ST[("Private storage: files, media, history")]
    end
    G["Google Gemini"]
    GS["Google Apps Script (every 5 min)"]
    MAIL["Gmail"]

    A & W -- "Google sign-in" --> AUTH
    A & W -- "HTTPS + sign-in token" --> API
    API --> AC --> CR --> DB & ST
    API --> AI --> G
    GS -- "who needs a reminder today?" --> API
    GS --> MAIL
```

| Layer | Technology | Why it was chosen |
|---|---|---|
| App | Expo SDK 58, React Native 0.88, TypeScript, Expo Router | One codebase for Android, iOS and web; file-based screens |
| Backend | Python 3.13, FastAPI, Pydantic | Typed request and response models, automatic API docs at `/docs` |
| Database and files | Supabase (Postgres, Storage, Auth) | Free tier, Google sign-in, row-level security |
| AI | Google Gemini (flash models, with fallbacks when busy) | Reads images and PDFs in Indian languages, free tier |
| Hosting | Render (API), EAS Hosting (website), EAS Build (Android app) | Free tiers, deploy from Git |
| Email | Google Apps Script and Gmail | Render's free plan cannot send mail. Apps Script sends reminders on a 5-minute timer, and one-time codes instantly as a web app |

The app never talks to the database directly. Every read and write goes
through the backend, which checks who is asking and what they may do.

## 2. Main flows

### Adding a document

```mermaid
sequenceDiagram
    actor U as User
    participant App
    participant API as Backend
    participant G as Gemini
    participant S as Supabase
    U->>App: Photograph or pick a document
    App->>API: POST /documents/extract (file)
    API->>API: Check type and size, find duplicates
    API->>G: Read this document
    G-->>API: Title, category, dates, amount, summary, text, lab values, medicines
    API-->>App: The details, for the user to check
    U->>App: Confirm, choose the family member
    App->>API: POST /documents (file + confirmed details)
    API->>API: Encrypt the file and the private text with the family's key
    API->>S: Save the file (Storage) and the row (Postgres)
    API-->>App: Saved document
    App->>App: Schedule phone reminders, update the widget
```

### Asking a question

1. The app sends the question (typed, or voice turned into text by `/ask/transcribe`).
2. The backend ranks the family's documents by how well they match the question
   and sends the best ones, with their full text, to Gemini (up to 70,000 characters).
3. Gemini answers in 1–3 sentences and names the documents it used. The app shows
   the answer with those documents as cards. The question is saved to History.

### Reminders

- **Phone:** the app schedules local notifications for every reminder, so they work offline.
- **Email:** every 5 minutes, Google Apps Script asks `POST /internal/reminders/due`
  (protected by a shared secret) who should get which email now. It sends those emails
  through Gmail and confirms with `/internal/reminders/sent`, so nothing is sent twice
  and a failed run is retried.

### Family access

The owner enters a family member's Google email and picks rights. The family member signs
in with that email, chooses the owner's vault, and every request then carries an
`X-Vault` header. The backend (`access.vault_owner`) checks the rights:

| Request | Right needed |
|---|---|
| Reading anything, asking questions | View (always given) |
| Adding, editing, reminders, sharing, attaching media | Add & edit |
| Moving to Recently deleted, removing media | Delete |
| Deleting for good, emptying Recently deleted, removing a family member | Owner only |

What a family member does is written to the owner's activity log (`activity.py`).

## 3. Data model

```mermaid
erDiagram
    AUTH_USER ||--o{ MEMBER : owns
    AUTH_USER ||--o{ DOCUMENT : owns
    MEMBER ||--o{ DOCUMENT : "filed under"
    MEMBER {
        text id PK
        uuid owner_id FK
        text name
        text relation
        jsonb info "emergency card (encrypted)"
    }
    DOCUMENT {
        text id PK
        uuid owner_id FK
        text member_id FK
        text category
        text title
        text issuer
        text document_date
        text expiry_date
        float amount
        text mime_type
        jsonb data "details, reminders, share links (token hashes), media, sealed private text and note"
    }
```

Files in the private `documents` storage bucket:

| Path | What |
|---|---|
| `{owner}/{doc}.{pdf,jpg,txt}` | The document or note (encrypted) |
| `{owner}/{doc}/media/{id}.{jpg,mp4…}` | Photos and videos attached to it (encrypted) |
| `{owner}/{doc}/thumb.jpg` | Small copy of a photo document for lists, made once (encrypted) |
| `{owner}/history.json` | Questions and answers (encrypted) |
| `{owner}/activity.json` | Activity log (encrypted) |
| `{owner}/folders.json` | Your own folders (names, encrypted). Each document keeps its folder id in `data.folder` |
| `{owner}/filing-rules.json` | Auto-filing rules: which kinds of new documents go into which of your folders (encrypted) |
| `{owner}/profile.jpg` | Profile photo (encrypted) |
| `{owner}/security-pin.json` | Hash of the website PIN (salted, slow, and mixed with a server-only key) |
| `_system/family-access.json` | Who has access to whose vault |

## 4. Security

| Threat | Protection |
|---|---|
| Someone reads another family's data | Every route needs a valid Supabase sign-in token; every query is filtered by `owner_id`; family access is checked per request |
| A copy of the database or storage leaks | Files, private text, notes and emergency cards encrypted with AES-256-GCM. Each family's key is derived with HKDF-SHA256 from a master key that exists only in Render's environment. The storage path is bound into each ciphertext, so a file moved elsewhere will not open, and any change is detected. Share links are stored only as a keyed hash of their token, and PIN hashes are mixed with a server-only key, so a copy holds no working link and no PIN that can be guessed offline |
| Direct access to Supabase with the public key | Row-level security on, no public policies; the storage bucket is private |
| Data read in transit | HTTPS everywhere; HSTS header |
| Clickjacking, content sniffing | `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, `no-referrer` headers |
| Huge uploads or uploads that aren't documents | Type checked from the file's own bytes; size capped while reading (10 MB per document page, 40 MB per video) |
| One account using up the AI quota | 60 AI requests per person per 10 minutes |
| Someone opens the website on a shared computer | 6-digit security PIN, locked after 5 wrong tries, reset only after a fresh Google sign-in. The server enforces it: browser requests are refused (423) until the PIN is entered in that sign-in, and the unlock ends after 15 idle minutes. Sign-out removes everything the account left in the browser |
| Phone left unlocked | Fingerprint / face lock; sign-in token kept in the phone's keychain; app excluded from phone backups; sign-out (or finding a different or no account at start-up) deletes every file and record kept on the phone; uploads waiting offline are filed only into the account that added them |
| A share link is forwarded | Links expire, can be stopped any time, and can need a PIN. Wrong PINs are counted one at a time, so many guesses sent at once still lock the link after 5; a stopped link can't come back |
| Family member deletes everything | Only the owner can delete for good (documents, Recently deleted, photos and videos on a document); others can only move documents to Recently deleted (30 days) |
| Right to erasure (DPDP Act 2023) | Profile › Delete my account removes all data and the sign-in at once |
| Someone with your unlocked phone deletes your account | Deleting needs DELETE typed and a 6-digit code emailed to the account's own address (valid 10 minutes, 5 tries, one new code per minute, stored only as a hash) |

**What it is not:** this is encryption at rest, not end-to-end encryption. The server
must read a document to run AI on it, answer questions, make share links and send
reminder emails. Titles, dates and categories stay readable to the server so lists,
sorting and reminders work.

## 5. Speed

| Where | What keeps it fast |
|---|---|
| Server waking up | Render's free plan sleeps after 15 idle minutes; the Apps Script timer calls the server every 5 minutes, so it stays awake (answers in about 0.25 s) |
| Lists | Answers are gzip-compressed; photo documents show a 240-pixel thumbnail made once on the server, never the full photo |
| Opening a file | Only the file's type and title are looked up (the private details aren't fetched or decrypted); the details screen starts the download before you tap Open; the website loads the PDF viewer in the background |
| Sign-in and first load | The website opens its connections to the server and Supabase while the app is still downloading; the app shows the saved copy first and refreshes behind it; sign-in checks and family rights are cached on the server |
| Download size | Each icon is imported on its own, so the website's JavaScript is 2.7 MB instead of 5 MB |

## 6. Testing

- `backend/tests/test_api.py`: 57 tests that run the real API against an in-memory
  fake of Supabase. They cover document isolation between families, every family-access
  right, owner-only deletes, encryption at rest (stored bytes are unreadable, tampering
  is detected, older files are upgraded), media, share links with PINs, the security
  PIN, reminders, search in Hindi and English, rate limits, security headers, the
  activity log, account deletion, thumbnails and compression.
- `npx tsc --noEmit`: type checks the whole app.
- GitHub Actions runs both on every push (`.github/workflows/tests.yml`).

## 7. API reference

The live, interactive version is at https://carekagaz-api.onrender.com/docs.

| Method and path | Purpose |
|---|---|
| `GET /health` | Status, and whether AI and encryption are on |
| `GET/POST /members`, `PUT/DELETE /members/{id}`, `PUT /members/{id}/info` | Family members and emergency cards |
| `POST /documents/extract` | Read a document with AI (nothing saved) |
| `POST /documents` | Save a document |
| `GET /documents`, `GET /documents/search?q=` | List, and search inside full text |
| `GET/PATCH/DELETE /documents/{id}` | Open, edit, move to Recently deleted (`?forever=true`: owner only) |
| `GET /documents/{id}/file` | The original file (`?thumb=true`: a small JPEG of a photo, for lists) |
| `POST /documents/{id}/media`, `GET/DELETE /documents/{id}/media/{mid}` | Photos and videos |
| `PUT /documents/{id}/reminders` | Reminders |
| `POST/DELETE /documents/{id}/share`, `GET /public/share/{token}…` | Share links |
| `GET /trash`, `POST /documents/{id}/restore`, `DELETE /trash` | Recently deleted |
| `POST /import/list`, `POST /import/one` | Import from Drive / Dropbox links |
| `POST /notes` | Save a note in your own words |
| `POST /ask`, `POST /ask/transcribe` | Ask a question, by text or voice |
| `GET/DELETE /history` | Question history |
| `GET /export` | Everything as one ZIP |
| `GET/PUT/DELETE /me/photo` | Profile photo |
| `GET/PUT /me/pin`, `POST /me/pin/check` | Website security PIN |
| `GET/POST /access`, `PUT/DELETE /access/{id}` | Family access |
| `GET /activity` | What family members did |
| `POST /me/delete-code`, `DELETE /me` | Email a one-time code, then delete my account with it |
| `POST /internal/reminders/due`, `/sent` | Used by the email scheduler (secret) |
