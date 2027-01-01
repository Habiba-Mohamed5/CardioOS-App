![CardioOS](frontend/public/cardio_hero.jpg)

# CardioOS

A clinical decision-support application for hypertension and cardiometabolic care. A doctor asks a treatment question, and CardioOS answers from published guidelines with the document, section and page behind every claim, so the answer can be checked against the source instead of trusted.

**First place, AI Clinical Decision Support Lite Hackathon (Creativa / Orange).**

**Live:** https://cardioos-api.habiba235183.workers.dev

## What it does

- **Guideline answers with citations.** Ask about a hypertension or cardiometabolic case and the assistant answers from WHO, AHA and NICE guidance, naming the document, section and page for each point it makes.
- **Doctor console.** Patient list, a chat per patient, an AI summary of the case, report review, notes, an audit log, and a benchmarking view that scores the assistant against a fixed question set.
- **Patient app.** Daily vitals, a symptom journal, medication schedule and reminders, a guideline consultation, and a photo-to-analysis flow for a medication box or a lab printout.
- **Clinical tools.** ASCVD risk calculator, drug interaction check, an emergency SOS panel, a live ECG widget and a printable report.
- **Accounts.** Doctor signup with email verification and password reset, and patients who join with a single-use invite code the doctor issues.
- **Billing.** Paymob checkout and webhook, ready for a merchant account.
- **Bilingual, right to left.** The interface is built for Arabic-speaking doctors and patients.

## How it is built

| Layer | What is there |
| --- | --- |
| Front end | React 19, Vite, Tailwind CSS, framer-motion, React Router, lucide icons, in `frontend/` |
| API | One Cloudflare Worker, `worker/index.js`, with plain `fetch` handlers for auth, doctor, patient, evaluation, medications, billing and admin |
| Database | Cloudflare D1 (SQLite). The Worker creates its tables on first use, and there is no separate migration step |
| Models | Gemini for the chat answers and for reading uploaded photos, `gemini-embedding-001` for retrieval embeddings |
| Retrieval | Guideline chunks with 768-dimension embeddings in D1, ranked by cosine similarity with a minimum-similarity floor so a weak match becomes a refusal instead of a guess |
| Email | Resend, for verification links and password resets |
| Payments | Paymob |

`worker/index.js` is the Worker as it is deployed: one module, no build step. The front end is built to `frontend/dist` and uploaded as the Worker's static assets, so the app and the API share one origin and one deploy.

The ingestion, chunking, retrieval tuning and safety evaluation that fed this app live in a separate repository, [clinic](https://github.com/Habiba-Mohamed5/clinic): four days of work over the WHO hypertension guideline with LangChain and ChromaDB, plus the refusal tests for the cases where the assistant has to say it does not know.

## Run it locally

Front end, against a local or deployed Worker:

```bash
cd frontend
npm install
VITE_API_URL=http://127.0.0.1:8787 npm run dev
```

Worker:

```bash
cd frontend && npm run build && cd ..
cd worker
npx wrangler d1 create cardioos          # put the id it prints into wrangler.toml
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put ADMIN_TOKEN
npx wrangler deploy
```

The guideline chunks have to be loaded into D1 before the assistant can answer; the Worker creates the tables but does not ingest the corpus itself. The ingestion code is in [clinic](https://github.com/Habiba-Mohamed5/clinic).

## Data and privacy

- No patient data is in this repository. Accounts, patients, vitals, readings and reports are created at runtime and live in D1.
- The model keys and the admin token are Worker secrets, never in the code.
- CardioOS is a decision-support prototype. It is not a medical device, and it does not replace a clinician's judgement.

## Stack

React, Vite, Tailwind CSS, JavaScript, Cloudflare Workers, D1, Gemini, Resend, Paymob.
