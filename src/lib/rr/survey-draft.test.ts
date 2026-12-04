import { describe, expect, it } from "vitest";
import { clearDraft, DRAFT_MAX_AGE_MS, draftKey, fitAnswers, loadDraft, saveDraft } from "./survey-draft";
import { maxChoicesOf, questionsForPeriod, validateSubmission, type SurveyQuestion } from "./pulse";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const draft = { step: 3, name: "Ani", contact: "", answers: { happiness: "Bahagia", tags: ["a", "b"] } };

describe("draf formulir", () => {
  it("tersimpan dan pulih utuh setelah halaman dimuat ulang", () => {
    const s = memory();
    saveDraft(s, "k", draft, 1000);
    expect(loadDraft(s, "k", 2000)).toEqual(draft);
  });
  it("link grup dan link pribadi punya draf sendiri", () => {
    expect(draftKey("tok")).not.toBe(draftKey("tok", "inv"));
  });
  it("kedaluwarsa dan terhapus setelah 3 hari", () => {
    const s = memory();
    saveDraft(s, "k", draft, 0);
    expect(loadDraft(s, "k", DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(s.getItem("k")).toBeNull();
  });
  it("hilang setelah terkirim", () => {
    const s = memory();
    saveDraft(s, "k", draft);
    clearDraft(s, "k");
    expect(loadDraft(s, "k")).toBeNull();
  });
  it("isi rusak atau penyimpanan ditolak browser tidak merusak formulir", () => {
    const s = memory();
    s.setItem("k", "{bukan json");
    expect(loadDraft(s, "k")).toBeNull();
    const ditolak = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => { throw new Error("x"); } };
    expect(() => saveDraft(ditolak, "k", draft)).not.toThrow();
    expect(loadDraft(ditolak, "k")).toBeNull();
    expect(() => clearDraft(ditolak, "k")).not.toThrow();
  });
});

describe("jawaban disesuaikan saat HR mengubah formulir yang sedang terbuka", () => {
  const P = "2026-12-01";
  // Sebelum diubah: semua pilihan ditawarkan. Sesudah: "Belum" berhenti ditawarkan (until bulan lalu),
  // skala dipersempit, "Lainnya" di pilihan ganda dibuang, satu pertanyaan diarsipkan, satu wajib baru.
  const after: SurveyQuestion[] = [
    { key: "status", label: "Sudah ditindaklanjuti?", type: "choice", required: true, options: [{ value: "Sudah" }, { value: "Belum", until: "2026-11-01" }, { value: "Sebagian" }] },
    { key: "nilai", label: "Nilai", type: "scale", min: 1, max: 4, required: true },
    { key: "alasan", label: "Alasan? (pilih maksimal 2)", type: "multi", options: [{ value: "a" }, { value: "b" }, { value: "c", until: "2026-11-01" }, { value: "d" }] },
    { key: "cerita", label: "Cerita", type: "text" },
    { key: "lama", label: "Pertanyaan lama", type: "text", hidden: true },
    { key: "baru", label: "Pertanyaan wajib baru", type: "choice", required: true, options: [{ value: "Ya" }, { value: "Tidak" }] },
  ];
  const shown = questionsForPeriod(after, P).filter((q) => !q.hidden); // yang dikirim server ke formulir

  it("jawaban yang masih berlaku dipertahankan apa adanya", () => {
    const answers = { status: "Sudah", nilai: 3, alasan: ["a", "b"], cerita: "aman" };
    expect(fitAnswers(shown, answers)).toEqual({ answers, changed: [] });
  });
  it("pilihan yang tidak ditawarkan lagi, nilai di luar skala, dan pilihan ganda yang tersentuh dibuang untuk dipilih ulang", () => {
    const r = fitAnswers(shown, { status: "Belum", nilai: 5, alasan: ["a", "c"], cerita: "x" });
    expect(r.answers).toEqual({ cerita: "x" });
    expect(r.changed).toEqual(["status", "nilai", "alasan"]);
  });
  it("jawaban untuk pertanyaan yang diarsipkan dibuang diam-diam (tidak perlu dijawab ulang)", () => {
    expect(fitAnswers(shown, { lama: "teks", cerita: "x" })).toEqual({ answers: { cerita: "x" }, changed: [] });
  });
  it("melewati batas pilihan yang baru = pilih ulang", () => {
    expect(fitAnswers(shown, { alasan: ["a", "b", "d"] }).changed).toEqual(["alasan"]);
    expect(fitAnswers(shown, { alasan: ["a", "d"] }).changed).toEqual([]);
  });
  it("hasilnya lolos validasi server begitu pertanyaan wajib yang baru dijawab", () => {
    const fit = fitAnswers(shown, { status: "Belum", nilai: 2, alasan: ["c"], lama: "teks" });
    expect(validateSubmission({ questions: questionsForPeriod(after, P) }, fit.answers).errors.length).toBeGreaterThan(0);
    const filled = { ...fit.answers, status: "Sebagian", baru: "Ya" };
    expect(validateSubmission({ questions: questionsForPeriod(after, P) }, filled)).toEqual({ answers: filled, errors: [] });
  });
});

describe("batas pilihan", () => {
  const q: SurveyQuestion = { key: "aktivitas", label: "Aktivitas favorit? (pilih maksimal 3)", type: "multi", options: ["a", "b", "c", "d"].map((value) => ({ value })) };
  it("dibaca dari tulisan pertanyaan", () => {
    expect(maxChoicesOf(q)).toBe(3);
    expect(maxChoicesOf({ ...q, label: "Alasan senang?" })).toBeNull();
    expect(maxChoicesOf({ ...q, type: "choice" })).toBeNull();
  });
  it("kiriman yang melewati batas ditolak, yang pas diterima", () => {
    expect(validateSubmission({ questions: [q] }, { aktivitas: ["a", "b", "c", "d"] }).errors).toEqual(["Aktivitas favorit? (pilih maksimal 3): pilih maksimal 3"]);
    expect(validateSubmission({ questions: [q] }, { aktivitas: ["a", "b", "c"] })).toEqual({ answers: { aktivitas: ["a", "b", "c"] }, errors: [] });
  });
});
