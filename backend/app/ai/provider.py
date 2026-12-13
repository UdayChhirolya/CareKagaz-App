"""The only place in CareKagaz that knows which AI company we use.

Everything else calls `get_provider()` and the three methods below.
Switching to another AI later means adding a provider class here and setting
AI_PROVIDER to its name; pipelines, database and UI stay the same.
"""

import logging
import time
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from abc import ABC, abstractmethod
from functools import lru_cache

import httpx

from app.ai.schemas import Answer, ExtractedDocument, FiledNote
from app import metrics
from app.config import get_settings

log = logging.getLogger("carekagaz.ai")

EXTRACT_PROMPT = """You read Indian household documents: bills and invoices, warranty cards,
insurance policies, bank papers (passbooks, statements, FDs, loans), ID cards,
vehicle papers, land and property papers, certificates, resumes and work papers
(offer letters, salary slips), prescriptions and lab reports. A document may have
several pages. Extract the fields in the schema. Rules:
- category: bank for bank/FD/loan papers; work for resumes, offer letters and salary
  slips; education for marksheets and certificates; property for land, house and rent.
- expiry_date: warranty end, policy end, validity, due date or maturity date. For a
  bill or invoice with a warranty period printed (e.g. "1 year warranty"), work out the
  end date from the purchase date.
- Only use what is printed on the document. Never guess a date or amount.
- Dates as YYYY-MM-DD. Amounts in INR as numbers.
- For lab reports, list every test with value, unit and the printed normal range.
- For prescriptions, list every medicine with dose, timing and duration.
- Mask Aadhaar, PAN and bank account numbers except the last 4 characters (XXXX-XXXX-1234).
- title: 2-5 words naming WHAT it is, not whose (e.g. "HbA1c & lipid profile",
  "Samsung fridge warranty", "Electricity bill · Oct 2026"). No person names.
- Documents may be in Hindi or another Indian language (land records like khatauni/khasra,
  ration cards, court and police papers, old certificates). Read them fully. Write title and
  summary in English; write person and place names in English letters. full_text keeps the
  original script; after it add a line "English:" with a short English translation of the
  key lines (names, numbers, dates, what the document is).
- language: the main language printed on it.
- keywords: 6-15 search words separated by commas, in English AND Devanagari AND Hinglish
  spelling, for what it is and the key names/places (e.g. "land record, khatauni, खतौनी,
  Orai, उरई, Ramesh, रमेश"), so a search in any of them finds it.
- full_text: the readable text of the document, at most 6000 characters. Keep every printed
  detail: names, addresses, branch names, IFSC/MICR codes, reference and registration numbers,
  and dates WITH their times (e.g. 12/03/2024 10:45 AM).
"""


def _rules_text(rules: list[dict] | None) -> str:
    """The user's own filing rules, so a document can go straight to their folder."""
    if not rules:
        return "- folder_rule: null.\n"
    lines = "\n".join(f"  [rule:{r['id']}] folder \"{r['folder']}\": {r['what']}" for r in rules)
    return (
        "- folder_rule: the user's FILING RULES are below. If this document clearly is the kind a rule\n"
        "  describes, set folder_rule to that rule's id (only the id, without 'rule:'). If none fits\n"
        "  clearly, null. The category is still filled as usual.\n"
        f"FILING RULES:\n{lines}\n"
    )


# How long a quick answer may take on one model before giving up on it.
QUICK_TIMEOUT_MS = 25_000
# How long one model gets alone before the next model is asked as well.
QUICK_HEAD_START_S = 4
SLOW_HEAD_START_S = 12  # reading a document: photos and PDFs take longer
# A model that was busy or timed out is tried last for this long.
BUSY_COOLDOWN_S = 180
# A little thinking for answers (about a second more) so details buried in long
# text, like a passbook's branch address, are not missed.
ANSWER_THINKING = 1024

ANSWER_PROMPT = """You are CareKagaz, a helpful assistant for one family's documents.
Answer ONLY from the documents below. Read each document's full text carefully: addresses,
branch names, IFSC codes, reference numbers and times are often only there.

Reply as JSON with:
- answer: 1-3 short, plain sentences in simple English. No markdown, no asterisks, no bullet
  symbols, no lists. Say whose document it is. Give dates like 12 Mar 2027 and include the
  time when the document prints one.
- facts: the exact details asked for, one per item, as label + value copied exactly from the
  document (e.g. "IFSC code" / "SBIN0006031", "Branch address" / "Tulsi Nagar, Orai",
  "Registration time" / "10:45 AM"). Leave empty when there is nothing specific to list.
- choices: ONLY when the question could mean two or more different documents of the same kind
  and does not say which one (e.g. "my account number" when there are SBI and Bandhan bank
  documents). Then do not pick one: set answer to a short question such as "Which account
  do you mean?", give one choice per matching document (label: 2-4 words naming it, e.g.
  "SBI · Orai City"; question: the full question naming that document), and add a last choice
  labelled "All of them". Otherwise leave choices empty.
- doc_ids: the ids (from [doc:<id>]) of the documents you used.

- filing_rule: ONLY when the user asks that a kind of document they upload should go into one
  of their own folders by itself from now on (e.g. "loan papers and NOCs should go to Loan
  Documents", "jo bhi loan ka upload karu woh Loan folder me jaye"). Give the folder's name and
  which documents. Then set answer to one short sentence confirming it, and remember to false.

- remember: true only when the message is the user TELLING you something to keep (a fact
  about them or family: blood group, a number, a date, a password hint, where something is
  kept) or asking you to remind them. Then answer can be empty; it will be saved separately.

Rules: if something is not in the documents, say so plainly and suggest adding that document.
Numbers shown masked (like XXXX1234) are stored masked for safety: give them as they are and
say only the last digits are kept. Never diagnose or give medical advice; for health questions
say what the report shows and suggest asking a doctor. The question may be in English, Hindi
or Hinglish; reply in the language asked for at the end. Keep facts' values exactly as in the
document (numbers, codes, names); labels follow the reply language. If asked where a document or its original is, use
its 'original kept at / note'. Use the earlier chat to understand short follow-ups.
"""


LANGUAGES = {
    "en": "simple English",
    "hi": "simple Hindi in Devanagari script (keep names, numbers and codes as they are)",
    "hinglish": "simple Hinglish: Hindi words written in English letters, like 'Aapka blood group B+ hai'",
}

NOTE_PROMPT = """The user is telling CareKagaz, their family document vault, something to keep.
File it like a document. Today is {today}. Family: {family}.
Keep every number, name, date and code exactly as told. Do not invent anything.
If they ask to be reminded, fill remind_on (and remind_time if a time was said); work out
relative dates like 'next Monday' or '15 tarikh' from today. Fill emergency only with what
the message says (blood group, allergies, conditions, regular medicines, doctor, emergency contact).
Write confirmation in {language}, e.g. "Saved to Medical: your blood group is B+."

MESSAGE: {text}"""


class AIBusyError(RuntimeError):
    """Every model we tried was busy or timed out. Safe to retry later."""


class AIProvider(ABC):
    @abstractmethod
    def extract(self, data: bytes, mime_type: str, rules: list[dict] | None = None) -> ExtractedDocument:
        """Read a document image/PDF and return structured fields."""

    @abstractmethod
    def transcribe(self, data: bytes, mime_type: str) -> str:
        """Turn a spoken question (any Indian language) into English text."""

    @abstractmethod
    def file_note(self, text: str, family: str, today: str, language: str = "en") -> FiledNote:
        """Turn something the user said into a filed note."""

    @abstractmethod
    def answer(self, question: str, context: str, previous: str = "", language: str = "en") -> Answer:
        """Answer a question using only the given document context."""


class GeminiProvider(AIProvider):
    def __init__(self) -> None:
        from google import genai
        from google.genai import types

        s = get_settings()
        if not s.gemini_api_key:
            raise RuntimeError("GEMINI_API_KEY is not set in backend/.env")
        # One attempt per model, then move on to the next model instead of
        # letting the SDK back off for minutes while the user waits.
        self._client = genai.Client(
            api_key=s.gemini_api_key,
            http_options=types.HttpOptions(
                base_url=s.gemini_base_url or None,
                timeout=s.ai_timeout_seconds * 1000,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        self._models = s.gemini_models
        self._busy_until: dict[str, float] = {}
        self._pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="gemini")

    def _ordered_models(self, quick: bool = False) -> list[str]:
        """Models that were busy in the last few minutes go to the back. Quick text
        tasks (answers, notes) start on the lite model: about 1 s instead of 2-4 s,
        with the bigger model as the backup."""
        now = time.monotonic()
        models = self._models
        if quick:
            models = [m for m in models if "lite" in m] + [m for m in models if "lite" not in m]
        healthy = [m for m in models if self._busy_until.get(m, 0) <= now]
        return healthy + [m for m in models if m not in healthy]

    def _call(self, model: str, contents, config, quick: bool, think: int):
        from google.genai import types

        cfg = config
        if quick:
            cfg = (config or types.GenerateContentConfig()).model_copy(
                update={"http_options": types.HttpOptions(timeout=QUICK_TIMEOUT_MS, retry_options=types.HttpRetryOptions(attempts=1))}
            )
            if "lite" not in model:  # lite models refuse a zero thinking budget
                cfg = cfg.model_copy(update={"thinking_config": types.ThinkingConfig(thinking_budget=think)})
        return self._client.models.generate_content(model=model, contents=contents, config=cfg)

    def _generate(self, contents, config=None, quick: bool = False, think: int = 0):
        """Ask the first model; if it has not answered within a few seconds, ask the
        next one too and use whichever answers first. Google's main model is often
        overloaded and hangs for 30+ s before saying so, while the lite model answers
        in 1-2 s. A model that was busy is tried last for a few minutes.
        quick: a short text task (answer, note): no thinking on the main model and
        a shorter head start before the next model joins."""
        from google.genai import errors

        models = self._ordered_models(quick)
        head_start = QUICK_HEAD_START_S if quick else SLOW_HEAD_START_S
        pending: dict[Future, str] = {}
        started: dict[Future, float] = {}
        last: Exception | None = None

        def count(fut: Future, model: str, outcome: str) -> None:
            metrics.ai_model(model, outcome, (time.monotonic() - started.get(fut, time.monotonic())) * 1000)

        def start_next() -> bool:
            if not models:
                return False
            model = models.pop(0)
            fut = self._pool.submit(self._call, model, contents, config, quick, think)
            pending[fut] = model
            started[fut] = time.monotonic()
            return True

        start_next()
        while pending:
            done, _ = wait(list(pending), timeout=head_start, return_when=FIRST_COMPLETED)
            if not done:  # nobody answered yet: let the next model race too
                start_next()
                continue
            for fut in done:
                model = pending.pop(fut)
                try:
                    result = fut.result()
                    count(fut, model, "ok")
                    # Models still thinking lost the race: slow right now, so try them last.
                    for slow in pending.values():
                        self._busy_until[slow] = time.monotonic() + BUSY_COOLDOWN_S
                    return result
                except errors.APIError as e:
                    # 429 = rate limit, 5xx = overloaded. Anything else is our bug: raise it.
                    if e.code not in (429, 500, 502, 503, 504):
                        count(fut, model, "error")
                        raise
                    count(fut, model, "busy")
                    log.warning("Gemini model %s unavailable (%s), trying next", model, e.code)
                    last = e
                except Exception as e:
                    # The SDK may use httpx or its fork httpx2; treat any timeout alike.
                    if not isinstance(e, TimeoutError) and "Timeout" not in type(e).__name__:
                        count(fut, model, "error")
                        raise
                    count(fut, model, "timeout")
                    log.warning("Gemini model %s timed out, trying next", model)
                    last = e
                self._busy_until[model] = time.monotonic() + BUSY_COOLDOWN_S
                if not pending:
                    start_next()
        raise AIBusyError("Our AI is busy right now. Please try again in a minute.") from last

    def extract(self, data: bytes, mime_type: str, rules: list[dict] | None = None) -> ExtractedDocument:
        from google.genai import types

        resp = self._generate(
            [types.Part.from_bytes(data=data, mime_type=mime_type), EXTRACT_PROMPT + _rules_text(rules)],
            types.GenerateContentConfig(
                response_mime_type="application/json",
                response_json_schema=ExtractedDocument.model_json_schema(),
            ),
        )
        return ExtractedDocument.model_validate_json(resp.text)

    def transcribe(self, data: bytes, mime_type: str) -> str:
        from google.genai import types

        resp = self._generate(
            [
                types.Part.from_bytes(data=data, mime_type=mime_type),
                "This is a person asking a question about their family's documents (bills, warranties, "
                "insurance, bank, medical reports). They may speak English, Hindi or Hinglish. "
                "Write their question as one short, clear English question. Keep names, brands and "
                "numbers exactly. Return only the question, nothing else. If nothing is said, return nothing.",
            ]
        )
        return (resp.text or "").strip().strip('"')

    def file_note(self, text: str, family: str, today: str, language: str = "en") -> FiledNote:
        from google.genai import types

        prompt = NOTE_PROMPT.format(today=today, family=family, language=LANGUAGES.get(language, LANGUAGES["en"]), text=text)
        resp = self._generate(
            prompt,
            types.GenerateContentConfig(response_mime_type="application/json", response_json_schema=FiledNote.model_json_schema()),
            quick=True,
        )
        return FiledNote.model_validate_json(resp.text)

    def answer(self, question: str, context: str, previous: str = "", language: str = "en") -> Answer:
        from google.genai import types

        prompt = ANSWER_PROMPT + (f"\nEARLIER IN THIS CHAT:\n{previous}\n" if previous else "") + (
            f"\nDOCUMENTS:\n{context}\n\nQUESTION: {question}\n\nReply in {LANGUAGES.get(language, LANGUAGES['en'])}."
        )
        resp = self._generate(
            prompt,
            types.GenerateContentConfig(response_mime_type="application/json", response_json_schema=Answer.model_json_schema()),
            quick=True,
            think=ANSWER_THINKING,
        )
        return Answer.model_validate_json(resp.text)


@lru_cache
def get_provider() -> AIProvider:
    name = get_settings().ai_provider.lower()
    if name == "gemini":
        return GeminiProvider()
    raise ValueError(f"Unknown AI_PROVIDER: {name}")
