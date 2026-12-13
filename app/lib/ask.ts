// Ask helpers: instant matches while typing, offline answers and tidy AI answers.
import type { DocumentSummary } from './api';
import { daysUntil } from './documents';

/** Instant matches while typing, before asking the AI. */
export function quickMatches(docs: DocumentSummary[], q: string, memberName: (id: string) => string): DocumentSummary[] {
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  if (!words.length) return [];
  return docs
    .map((d) => {
      const hay = [d.title, d.issuer, d.category, d.note, d.keywords, memberName(d.member_id)].filter(Boolean).join(' ').toLowerCase();
      return { d, score: words.filter((w) => hay.includes(w)).length };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((x) => x.d);
}

/** With no internet: answer from the saved list on this device. Finds documents
 * by their words, and handles "what expires / is due" questions by date. */
export function offlineAnswer(
  docs: DocumentSummary[],
  q: string,
  memberName: (id: string) => string,
): { answer: string; documents: DocumentSummary[] } {
  const lead = "You're offline, so this comes from the documents saved on this device.";
  if (/expir|renew|due|ending|ends|valid|warrant/i.test(q)) {
    const soon = docs
      .map((d) => ({ d, days: daysUntil(d.expiry_date) }))
      .filter((x): x is { d: DocumentSummary; days: number } => x.days !== null && x.days >= 0)
      .sort((a, b) => a.days - b.days)
      .slice(0, 5);
    const named = quickMatches(docs, q, memberName).filter((d) => d.expiry_date);
    const pick = named.length ? named : soon.map((x) => x.d);
    if (pick.length) return { answer: `${lead} These end soonest:`, documents: pick };
  }
  const found = quickMatches(docs, q, memberName);
  if (found.length) return { answer: `${lead} These match your question:`, documents: found };
  return { answer: `${lead} Nothing matched. Try a name, a company or a kind of document, or ask again when you're back online.`, documents: [] };
}

/** Answers read as plain, calm prose: no markdown stars, ticks or bullet marks. */
export function cleanAnswer(text: string): string {
  return text
    .replace(/\s*\[doc:[^\]]*\]/g, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/^\s*[*•-]\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
