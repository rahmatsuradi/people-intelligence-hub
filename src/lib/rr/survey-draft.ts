/* ═══════════════════════════════════════════════════════════════════════════
   Draf formulir survei, tersimpan di browser pengisi (localStorage), TIDAK di server.
   Di HP, berpindah ke WhatsApp lalu kembali sering membuat halaman dimuat ulang; tanpa draf
   semua jawaban hilang dan orang malas mengulang.

   Draf per link (+ link pribadi), dihapus begitu jawaban terkirim, dan kedaluwarsa setelah
   DRAFT_MAX_AGE_MS supaya jawaban tidak tertinggal lama di HP yang dipakai bersama.
   Penyimpanan bisa saja ditolak browser (mode privat), jadi semua akses aman bila gagal.
   ═══════════════════════════════════════════════════════════════════════════ */

import { maxChoicesOf, type AnswerValue, type SurveyQuestion } from "./pulse";

export const DRAFT_MAX_AGE_MS = 3 * 24 * 3_600_000;

export interface SurveyDraft { step: number; name: string; contact: string; answers: Record<string, AnswerValue> }

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const draftKey = (token: string, invite?: string) => `survei-draft:${token}:${invite ?? ""}`;

export function saveDraft(store: Store, key: string, draft: SurveyDraft, now = Date.now()): void {
  try { store.setItem(key, JSON.stringify({ ...draft, savedAt: now })); } catch { /* penyimpanan penuh/ditolak: formulir tetap jalan */ }
}

export function loadDraft(store: Store, key: string, now = Date.now()): SurveyDraft | null {
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<SurveyDraft> & { savedAt?: number };
    if (typeof d.savedAt !== "number" || now - d.savedAt > DRAFT_MAX_AGE_MS) { store.removeItem(key); return null; }
    if (!d.answers || typeof d.answers !== "object" || Array.isArray(d.answers)) return null;
    return { step: Number.isInteger(d.step) && d.step! >= 0 ? d.step! : 0, name: String(d.name ?? ""), contact: String(d.contact ?? ""), answers: d.answers };
  } catch { return null; }
}

export function clearDraft(store: Store, key: string): void {
  try { store.removeItem(key); } catch { /* tidak apa-apa */ }
}

/**
 * Sesuaikan jawaban yang sudah diisi dengan formulir yang sedang berlaku. HR bisa mengubah
 * pertanyaan (editor di /pulse) saat link masih terbuka, jadi draf lama atau isian yang sedang
 * berjalan bisa memuat pilihan yang tidak ditawarkan lagi, nilai skala di luar rentang, atau
 * jawaban untuk pertanyaan yang sudah diarsipkan — server menolak semuanya (validateSubmission).
 * Jawaban seperti itu dibuang supaya pengisi cukup memilih ulang, bukan terjebak tidak bisa kirim.
 * `questions` = pertanyaan yang ditampilkan formulir (sudah tanpa yang tersembunyi).
 * `changed` = pertanyaan yang masih ada tetapi jawabannya harus dipilih ulang.
 */
export function fitAnswers(questions: SurveyQuestion[], answers: Record<string, AnswerValue>): { answers: Record<string, AnswerValue>; changed: string[] } {
  const byKey = new Map(questions.map((q) => [q.key, q]));
  const out: Record<string, AnswerValue> = {};
  const changed: string[] = [];
  for (const [key, v] of Object.entries(answers)) {
    const q = byKey.get(key);
    if (!q) continue; // pertanyaannya tidak ditanyakan lagi
    let keep: AnswerValue | null = v;
    const allowed = q.options?.map((o) => o.value);
    if (q.type === "scale") {
      const n = Number(v);
      keep = Number.isInteger(n) && (q.min === undefined || n >= q.min) && (q.max === undefined || n <= q.max) ? n : null;
    } else if (q.type === "multi") {
      const arr = (Array.isArray(v) ? v : [v]).map(String);
      const max = maxChoicesOf(q);
      keep = arr.every((x) => !allowed || allowed.includes(x)) && (!max || arr.length <= max) && arr.length ? arr : null;
    } else if (q.type === "choice") {
      keep = Array.isArray(v) || (allowed && !allowed.includes(String(v))) ? null : String(v);
    }
    if (keep === null) changed.push(key); else out[key] = keep;
  }
  return { answers: out, changed };
}
