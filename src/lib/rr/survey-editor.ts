/* ═══════════════════════════════════════════════════════════════════════════
   Editor daftar pertanyaan survei — tab "Daftar pertanyaan" di /pulse (khusus HR).

   Definisi pertanyaan = DATA di pi_surveys.questions. Jawaban lama tersimpan per `key` pertanyaan
   dan per `value` pilihan, dan ringkasan, KPI, tema, serta rapor membaca keduanya. Karena itu editor
   ini dibuat supaya TIDAK BISA merusak data lama, bukan sekadar "hati-hati":
   - key, jenis, rentang skala, serta nilai (value) dan skor pilihan yang sudah tersimpan dikunci;
     yang boleh diubah adalah tulisannya (label, keterangan, ujung skala, bagian, wajib/tidak, urutan).
   - "Hapus" pertanyaan = tidak ditanyakan lagi (`hidden`), "hapus" pilihan = tidak ditawarkan lagi
     (`until`). Jawaban lama tetap terbaca dan bisa ditanyakan/ditawarkan lagi kapan saja.
   - Pertanyaan angka utama (`headline`) dan pengelompok (`segments`) tidak bisa diarsipkan.
   - Syarat tampil (`showIf`) harus menunjuk pertanyaan yang masih ditanyakan dan letaknya LEBIH AWAL:
     validateSubmission() di server memeriksa berurutan, jadi anak sebelum induk = tidak pernah tampil.
   - Hanya masalah BARU yang menahan simpan. Definisi asli di database bisa saja sudah punya keanehan
     (mis. gerbang yang sengaja disembunyikan); itu ditampilkan sebagai catatan, tidak memblokir.
   - Urutan yang disimpan = urutan yang tampil di formulir (dikelompokkan per bagian), dan pertanyaan
     yang sudah tidak ditanyakan tidak dipindah dari tempatnya.

   Fungsi murni, diuji di survey-editor.test.ts. Penyimpanan (saveQuestions) memakai updated_at sebagai
   penanda versi supaya dua HR yang menyunting bersamaan tidak saling menimpa diam-diam.
   ═══════════════════════════════════════════════════════════════════════════ */

import { supabase } from "../supabase";
import { BLOCK_PREFIX, periodLabel, type QuestionType, type SurveyOption, type SurveyQuestion } from "./pulse";

export const TYPE_LABEL: Record<QuestionType, string> = {
  choice: "Pilih satu", multi: "Pilih beberapa", scale: "Skala angka", text: "Isian teks",
};

/** Diisi server dari data karyawan, bukan ditanyakan (lihat /api/survei). Tidak boleh dimunculkan di formulir. */
export const SYSTEM_KEYS = ["jabatan"];

export const DEFAULT_SECTION = "Pertanyaan";
const ARCHIVE_SECTION = "Arsip";

export interface SurveyRefs {
  /** Kunci angka utama (pi_surveys.headline). */
  headline: string[];
  /** Kunci pengelompok (pi_surveys.segments). */
  segments: string[];
}

const addMonths = (period: string, n: number) => {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
};

export const sectionOf = (q: Pick<SurveyQuestion, "section">) => q.section?.trim() || DEFAULT_SECTION;
export const optionText = (o: SurveyOption) => o.label ?? o.value;

/** Masih ditanyakan untuk bulan yang dinilai ini (pertanyaan kuartalan dan yang baru mulai nanti tetap dihitung aktif). */
export function isAsked(q: Pick<SurveyQuestion, "hidden" | "until">, period: string): boolean {
  return !q.hidden && !(q.until && period > q.until);
}

export function isOffered(o: SurveyOption, period: string): boolean {
  return !o.until || period <= o.until;
}

/* ─── Tampilan: bagian & pertanyaan yang tidak ditanyakan lagi ─── */

export interface EditorView {
  /** Urutan bagian = urutan langkah di formulir (bagian pertama kali muncul). */
  sections: { name: string; keys: string[] }[];
  inactive: { key: string; reason: string }[];
}

export function editorView(questions: SurveyQuestion[], period: string): EditorView {
  const sections = new Map<string, string[]>();
  const inactive: EditorView["inactive"] = [];
  for (const q of questions) {
    if (isAsked(q, period)) {
      const s = sectionOf(q);
      sections.set(s, [...(sections.get(s) ?? []), q.key]);
    } else {
      inactive.push({
        key: q.key,
        reason: SYSTEM_KEYS.includes(q.key) ? "Diisi otomatis dari data karyawan"
          : q.hidden ? "Tidak ditanyakan lagi"
          : `Terakhir ditanyakan ${periodLabel(q.until!)}`,
      });
    }
  }
  return { sections: [...sections.entries()].map(([name, keys]) => ({ name, keys })), inactive };
}

/**
 * Menaruh pertanyaan aktif ke slot-slot pertanyaan aktif sesuai urutan baru. Pertanyaan yang tidak
 * ditanyakan lagi tetap di tempatnya, supaya tampilan bulan-bulan lama tidak ikut berubah.
 */
function applyActiveOrder(questions: SurveyQuestion[], order: string[], period: string): SurveyQuestion[] {
  const byKey = new Map(questions.map((q) => [q.key, q]));
  const queue = order.map((k) => byKey.get(k)!).filter(Boolean);
  return questions.map((q) => (isAsked(q, period) ? queue.shift()! : q));
}

/** Urutan tersimpan = urutan formulir: pertanyaan aktif dikelompokkan per bagian. */
export function normalizeOrder(questions: SurveyQuestion[], period: string): SurveyQuestion[] {
  return applyActiveOrder(questions, editorView(questions, period).sections.flatMap((s) => s.keys), period);
}

/** Geser pertanyaan satu langkah ke atas/bawah di dalam bagiannya. */
export function moveQuestion(questions: SurveyQuestion[], key: string, dir: -1 | 1, period: string): SurveyQuestion[] {
  const view = editorView(questions, period);
  const order = view.sections.map((s) => [...s.keys]);
  for (const keys of order) {
    const i = keys.indexOf(key);
    if (i < 0) continue;
    const j = i + dir;
    if (j < 0 || j >= keys.length) return questions;
    [keys[i], keys[j]] = [keys[j], keys[i]];
    return applyActiveOrder(questions, order.flat(), period);
  }
  return questions;
}

/** Geser satu bagian (langkah formulir) ke atas/bawah. */
export function moveSection(questions: SurveyQuestion[], name: string, dir: -1 | 1, period: string): SurveyQuestion[] {
  const sections = editorView(questions, period).sections;
  const i = sections.findIndex((s) => s.name === name);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= sections.length) return questions;
  [sections[i], sections[j]] = [sections[j], sections[i]];
  return applyActiveOrder(questions, sections.flatMap((s) => s.keys), period);
}

export function renameSection(questions: SurveyQuestion[], from: string, to: string, period: string): SurveyQuestion[] {
  const name = to.trim();
  if (!name) return questions;
  return normalizeOrder(questions.map((q) => (isAsked(q, period) && sectionOf(q) === from ? { ...q, section: name } : q)), period);
}

/* ─── Mengubah pertanyaan ─── */

/** Bagian yang boleh diubah dari pertanyaan yang sudah tersimpan. */
export type QuestionPatch = Partial<Pick<SurveyQuestion, "label" | "required" | "section" | "help" | "minLabel" | "maxLabel" | "showIf">>;
/** Pertanyaan baru (belum tersimpan) juga boleh diganti jenis dan rentang skalanya. */
export type NewQuestionPatch = QuestionPatch & Partial<Pick<SurveyQuestion, "type" | "min" | "max">>;

const clean = (q: SurveyQuestion): SurveyQuestion => {
  const out = { ...q } as Record<string, unknown>;
  for (const k of ["help", "minLabel", "maxLabel", "section"]) if (typeof out[k] === "string" && !(out[k] as string).trim()) delete out[k];
  if (!out.required) delete out.required;
  if (!out.showIf) delete out.showIf;
  return out as unknown as SurveyQuestion;
};

export function updateQuestion(questions: SurveyQuestion[], key: string, patch: NewQuestionPatch, period: string): SurveyQuestion[] {
  const next = questions.map((q) => {
    if (q.key !== key) return q;
    const u: SurveyQuestion = { ...q, ...patch };
    if (patch.type && patch.type !== q.type) {
      if (patch.type === "scale") { u.min = u.min ?? 1; u.max = u.max ?? 5; delete u.options; }
      else if (patch.type === "text") { delete u.options; delete u.min; delete u.max; delete u.minLabel; delete u.maxLabel; }
      else { u.options = q.options ?? []; delete u.min; delete u.max; delete u.minLabel; delete u.maxLabel; }
    }
    return clean(u);
  });
  if (!("section" in patch)) return next;
  // Pindah bagian: pertanyaan masuk di AKHIR bagian tujuannya, bukan di tempat lamanya.
  const moved = next.find((q) => q.key === key)!;
  const before = questions.find((q) => q.key === key);
  if (!before || sectionOf(before) === sectionOf(moved)) return normalizeOrder(next, period);
  const rest = next.filter((q) => q.key !== key);
  const view = editorView(rest, period);
  const sec = view.sections.find((x) => x.name === sectionOf(moved));
  const after = sec ? sec.keys.at(-1) : view.sections.at(-1)?.keys.at(-1);
  const i = after ? rest.findIndex((q) => q.key === after) + 1 : rest.length;
  return normalizeOrder([...rest.slice(0, i), moved, ...rest.slice(i)], period);
}

/** Kunci baru dari teks pertanyaan: huruf kecil + garis bawah, tidak pernah sama dengan kunci mana pun (termasuk arsip). */
export function newKey(label: string, existing: Iterable<string>): string {
  const taken = new Set(existing);
  const base = `q_${label.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32) || "baru"}`.replace(/_+$/, "");
  let k = base;
  for (let n = 2; taken.has(k); n++) k = `${base}_${n}`;
  return k;
}

/** Tambah pertanyaan di akhir bagian `section` (atau di akhir formulir untuk bagian baru). */
export function addQuestion(questions: SurveyQuestion[], input: { label: string; type: QuestionType; section: string }, period: string): { questions: SurveyQuestion[]; key: string } {
  const key = newKey(input.label || "pertanyaan baru", questions.map((q) => q.key));
  const q: SurveyQuestion = clean({
    key, label: input.label, type: input.type, section: input.section.trim() || DEFAULT_SECTION,
    ...(input.type === "choice" || input.type === "multi" ? { options: [] } : {}),
    ...(input.type === "scale" ? { min: 1, max: 5 } : {}),
  });
  const view = editorView(questions, period);
  const sec = view.sections.find((s) => s.name === sectionOf(q));
  const after = sec ? sec.keys.at(-1)! : view.sections.at(-1)?.keys.at(-1);
  const i = after ? questions.findIndex((x) => x.key === after) + 1 : questions.length;
  const next = [...questions.slice(0, i), q, ...questions.slice(i)];
  return { questions: normalizeOrder(next, period), key };
}

/** Alasan sebuah pertanyaan tidak boleh berhenti ditanyakan. Kosong = boleh. */
export function archiveBlockers(questions: SurveyQuestion[], key: string, refs: SurveyRefs, period: string): string[] {
  const out: string[] = [];
  if (refs.headline.includes(key)) out.push("Dipakai sebagai angka utama di dashboard.");
  if (refs.segments.includes(key)) out.push("Dipakai untuk mengelompokkan hasil (rincian per kelompok).");
  const deps = questions.filter((q) => q.key !== key && isAsked(q, period) && q.showIf?.key === key);
  if (deps.length) out.push(`Menjadi syarat tampil pertanyaan lain: ${deps.map((d) => `"${d.label}"`).join(", ")}. Ubah syarat itu dulu.`);
  return out;
}

/**
 * Berhenti menanyakan. Pertanyaan yang belum pernah tersimpan dihapus saja; yang sudah tersimpan
 * hanya disembunyikan supaya jawaban lamanya tetap terbaca.
 */
export function archiveQuestion(questions: SurveyQuestion[], original: SurveyQuestion[], key: string): SurveyQuestion[] {
  if (!original.some((q) => q.key === key)) return questions.filter((q) => q.key !== key);
  return questions.map((q) => (q.key === key ? { ...q, hidden: true } : q));
}

/** Tanyakan lagi: muncul di akhir bagiannya (bagian "Arsip" diganti bagian terakhir formulir). */
export function restoreQuestion(questions: SurveyQuestion[], key: string, period: string): SurveyQuestion[] {
  if (SYSTEM_KEYS.includes(key)) return questions;
  const lastSection = editorView(questions, period).sections.at(-1)?.name ?? DEFAULT_SECTION;
  const q = questions.find((x) => x.key === key);
  if (!q) return questions;
  const back: SurveyQuestion = { ...q };
  delete back.hidden;
  if (back.until && period > back.until) delete back.until;
  if (sectionOf(back) === ARCHIVE_SECTION) back.section = lastSection;
  const rest = questions.filter((x) => x.key !== key);
  const view = editorView(rest, period);
  const sec = view.sections.find((s) => s.name === sectionOf(back));
  const after = sec ? sec.keys.at(-1) : view.sections.at(-1)?.keys.at(-1);
  const i = after ? rest.findIndex((x) => x.key === after) + 1 : rest.length;
  return normalizeOrder([...rest.slice(0, i), back, ...rest.slice(i)], period);
}

/* ─── 360: bagian penilaian per orang ─── */

const RATER_KEY = "rater";
const blockOf = (key: string) => Number(/^p(\d+)_/.exec(key)?.[1] ?? 0);
const personBlocks = (questions: SurveyQuestion[], period: string) =>
  questions.filter((q) => isAsked(q, period) && blockOf(q.key) > 0 && sectionOf(q).startsWith(BLOCK_PREFIX));

/** Nama di daftar penilai yang belum punya bagian "Penilaian untuk …" (Leader dinilai di bagiannya sendiri). */
export function missing360Targets(questions: SurveyQuestion[], period: string, leader?: string | null): string[] {
  const blocks = personBlocks(questions, period);
  if (!blocks.length) return []; // belum ada contoh bagian yang bisa disalin
  const rated = new Set(blocks.map((q) => sectionOf(q).slice(BLOCK_PREFIX.length).trim().toLowerCase()));
  const offered = questions.find((q) => q.key === RATER_KEY)?.options?.filter((o) => isOffered(o, period)) ?? [];
  return offered.map((o) => o.value).filter((v) => v !== leader && !rated.has(v.trim().toLowerCase()));
}

/**
 * Buat bagian penilaian untuk `name` dengan menyalin bagian yang pertanyaannya paling lengkap:
 * kunci p<n> baru (tidak pernah memakai ulang nomor lama, termasuk `usedBlocks` dari pengaturan),
 * nama di tulisan diganti, dan orang itu tidak ditanya soal dirinya sendiri.
 */
export function add360Block(questions: SurveyQuestion[], name: string, period: string, usedBlocks: string[] = []): SurveyQuestion[] {
  if (!missing360Targets(questions, period).includes(name)) return questions;
  const groups = new Map<number, SurveyQuestion[]>();
  for (const q of personBlocks(questions, period)) groups.set(blockOf(q.key), [...(groups.get(blockOf(q.key)) ?? []), q]);
  const [, template] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || b[0] - a[0])[0];
  const n = 1 + Math.max(...questions.map((q) => blockOf(q.key)), ...usedBlocks.map((b) => Number(b.replace(/\D/g, "")) || 0));
  const old = sectionOf(template[0]).slice(BLOCK_PREFIX.length).trim();
  const oldName = new RegExp(`(?<![\\p{L}])${old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "gu");
  const rename = (s: string) => s.replace(oldName, () => name);

  const copies = template.map((q) => {
    const copy: SurveyQuestion = {
      ...q, key: q.key.replace(/^p\d+_/, `p${n}_`), label: rename(q.label), section: `${BLOCK_PREFIX}${name}`,
      showIf: { key: RATER_KEY, notIn: [name] },
    };
    if (copy.help) copy.help = rename(copy.help);
    delete copy.since;
    delete copy.until;
    return copy;
  });
  const last = personBlocks(questions, period).at(-1)!.key;
  const at = questions.findIndex((q) => q.key === last) + 1;
  return normalizeOrder([...questions.slice(0, at), ...copies, ...questions.slice(at)], period);
}

/* ─── Pilihan jawaban ─── */

const savedValues = (original: SurveyQuestion[], key: string) => new Set(original.find((q) => q.key === key)?.options?.map((o) => o.value) ?? []);
const mapOptions = (questions: SurveyQuestion[], key: string, f: (opts: SurveyOption[]) => SurveyOption[]) =>
  questions.map((q) => (q.key === key ? { ...q, options: f(q.options ?? []) } : q));

/** Pertanyaan ini memakai skor per pilihan (mis. bahagia 1–4), jadi pilihan baru wajib diberi skor. */
export const usesScores = (q: SurveyQuestion) => !!q.options?.some((o) => typeof o.score === "number");

export function addOption(questions: SurveyQuestion[], key: string, text: string, score?: number): SurveyQuestion[] {
  const value = text.trim();
  if (!value) return questions;
  return mapOptions(questions, key, (opts) => [...opts, { value, ...(typeof score === "number" ? { score } : {}) }]);
}

/**
 * Ubah tulisan pilihan. Pilihan yang sudah tersimpan hanya berganti `label` (nilainya = kunci jawaban
 * lama); pilihan baru berganti nilai sekaligus.
 */
export function setOptionText(questions: SurveyQuestion[], original: SurveyQuestion[], key: string, value: string, text: string): SurveyQuestion[] {
  const saved = savedValues(original, key).has(value);
  return mapOptions(questions, key, (opts) => opts.map((o) => {
    if (o.value !== value) return o;
    if (!saved) return { ...o, value: text };
    const next: SurveyOption = { ...o, label: text };
    if (!text.trim() || text === o.value) delete next.label;
    return next;
  }));
}

/** Skor hanya bisa diatur untuk pilihan baru: mengubah skor lama menggeser rata-rata bulan-bulan lalu. */
export function setOptionScore(questions: SurveyQuestion[], original: SurveyQuestion[], key: string, value: string, score: number | undefined): SurveyQuestion[] {
  if (savedValues(original, key).has(value)) return questions;
  return mapOptions(questions, key, (opts) => opts.map((o) => {
    if (o.value !== value) return o;
    const next: SurveyOption = { ...o, score };
    if (typeof score !== "number" || Number.isNaN(score)) delete next.score;
    return next;
  }));
}

/** Berhenti menawarkan pilihan mulai bulan `period`. Pilihan yang belum tersimpan dihapus. */
export function removeOption(questions: SurveyQuestion[], original: SurveyQuestion[], key: string, value: string, period: string): SurveyQuestion[] {
  if (!savedValues(original, key).has(value)) return mapOptions(questions, key, (opts) => opts.filter((o) => o.value !== value));
  return mapOptions(questions, key, (opts) => opts.map((o) => (o.value === value ? { ...o, until: addMonths(period, -1) } : o)));
}

export function reofferOption(questions: SurveyQuestion[], key: string, value: string): SurveyQuestion[] {
  return mapOptions(questions, key, (opts) => opts.map((o) => {
    if (o.value !== value) return o;
    const next = { ...o };
    delete next.until;
    return next;
  }));
}

export function moveOption(questions: SurveyQuestion[], key: string, value: string, dir: -1 | 1): SurveyQuestion[] {
  return mapOptions(questions, key, (opts) => {
    const i = opts.findIndex((o) => o.value === value);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= opts.length) return opts;
    const next = [...opts];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
}

/* ─── Syarat tampil ─── */

/** Pertanyaan yang boleh jadi syarat tampil `key`: masih ditanyakan, letaknya lebih awal, bukan skala. */
export function showIfCandidates(questions: SurveyQuestion[], key: string, period: string): SurveyQuestion[] {
  const order = editorView(questions, period).sections.flatMap((s) => s.keys);
  const at = order.indexOf(key);
  const byKey = new Map(questions.map((q) => [q.key, q]));
  return order.slice(0, Math.max(0, at)).map((k) => byKey.get(k)!).filter((q) => q.type !== "scale");
}

/** Kalimat syarat tampil untuk dibaca HR. */
export function describeShowIf(q: SurveyQuestion, questions: SurveyQuestion[]): string | null {
  if (!q.showIf) return null;
  const parent = questions.find((x) => x.key === q.showIf!.key);
  const name = parent ? `"${parent.label}"` : `pertanyaan "${q.showIf.key}"`;
  const label = (v: string) => { const o = parent?.options?.find((x) => x.value === v); return o ? optionText(o) : v; };
  if (q.showIf.in?.length) return `Hanya tampil bila ${name} dijawab ${q.showIf.in.map(label).join(" / ")}`;
  if (q.showIf.notIn?.length) return `Tidak tampil bila ${name} dijawab ${q.showIf.notIn.map(label).join(" / ")}`;
  return `Hanya tampil bila ${name} diisi`;
}

/* ─── Pemeriksaan sebelum simpan ─── */

/** `code` + `key` mengenali masalah yang sama sebelum dan sesudah diedit, walau teks pertanyaannya berubah. */
export interface Problem { key?: string; code: string; text: string }

export function definitionProblems(questions: SurveyQuestion[], period: string, refs: SurveyRefs): Problem[] {
  const out: Problem[] = [];
  const order = normalizeOrder(questions, period);
  const index = new Map(order.map((q, i) => [q.key, i]));
  const byKey = new Map(order.map((q) => [q.key, q]));
  const seen = new Set<string>();
  for (const q of order) {
    if (seen.has(q.key)) out.push({ key: q.key, code: "dup_key", text: `Kunci pertanyaan "${q.key}" dipakai dua kali.` });
    seen.add(q.key);
    if (!isAsked(q, period)) continue;
    const name = q.label.trim() ? `"${q.label.trim().slice(0, 60)}"` : "Pertanyaan tanpa teks";
    if (!q.label.trim()) out.push({ key: q.key, code: "empty_label", text: "Ada pertanyaan yang teksnya masih kosong." });
    if (q.type === "choice" || q.type === "multi") {
      const offered = (q.options ?? []).filter((o) => isOffered(o, period));
      if (offered.length < 2) out.push({ key: q.key, code: "few_options", text: `${name}: butuh minimal 2 pilihan jawaban.` });
      if ((q.options ?? []).some((o) => !o.value.trim() || !optionText(o).trim())) out.push({ key: q.key, code: "empty_option", text: `${name}: ada pilihan yang tulisannya kosong.` });
      const texts = offered.map((o) => optionText(o).trim().toLowerCase());
      const values = (q.options ?? []).map((o) => o.value.trim().toLowerCase());
      if (new Set(texts).size !== texts.length || new Set(values).size !== values.length) out.push({ key: q.key, code: "dup_option", text: `${name}: ada pilihan yang sama persis.` });
      if (usesScores(q) && offered.some((o) => typeof o.score !== "number")) out.push({ key: q.key, code: "missing_score", text: `${name}: pilihan baru perlu diberi skor seperti pilihan lainnya.` });
    }
    if (q.type === "scale") {
      const min = q.min ?? 1, max = q.max ?? 5;
      if (!Number.isInteger(min) || !Number.isInteger(max) || min >= max || max - min > 10) out.push({ key: q.key, code: "scale_range", text: `${name}: rentang skala harus angka bulat, dari kecil ke besar, paling banyak 11 angka.` });
    }
    if (q.showIf) {
      const p = byKey.get(q.showIf.key);
      if (!p) out.push({ key: q.key, code: "showif_missing", text: `${name}: syarat tampilnya menunjuk pertanyaan yang tidak ada.` });
      else if (!isAsked(p, period)) out.push({ key: q.key, code: "showif_inactive", text: `${name}: syarat tampilnya "${p.label}" sudah tidak ditanyakan, jadi pertanyaan ini tidak pernah muncul.` });
      else if ((index.get(p.key) ?? 0) > (index.get(q.key) ?? 0)) out.push({ key: q.key, code: "showif_order", text: `${name}: harus diletakkan setelah "${p.label}" yang menjadi syarat tampilnya.` });
      else if (p.options) {
        const vals = new Set(p.options.map((o) => o.value));
        const used = [...(q.showIf.in ?? []), ...(q.showIf.notIn ?? [])];
        if (used.some((v) => !vals.has(v))) out.push({ key: q.key, code: "showif_value", text: `${name}: syarat tampilnya memakai pilihan yang tidak ada di "${p.label}".` });
        if (q.showIf.in && !q.showIf.in.length) out.push({ key: q.key, code: "showif_empty", text: `${name}: pilih minimal satu jawaban "${p.label}" yang memunculkan pertanyaan ini.` });
      }
    }
  }
  for (const k of [...refs.headline, ...refs.segments]) {
    const q = byKey.get(k);
    if (q && !isAsked(q, period)) out.push({ key: k, code: "ref_inactive", text: `"${q.label}" dipakai di dashboard, jadi harus tetap ditanyakan.` });
  }
  return out;
}

/** Penjaga terakhir: hal yang tidak boleh berubah dari definisi tersimpan (seharusnya mustahil lewat layar). */
export function lockViolations(original: SurveyQuestion[], edited: SurveyQuestion[]): Problem[] {
  const out: Problem[] = [];
  const byKey = new Map(edited.map((q) => [q.key, q]));
  for (const o of original) {
    const e = byKey.get(o.key);
    if (!e) { out.push({ key: o.key, code: "lock_missing", text: `Pertanyaan "${o.label}" hilang — pertanyaan lama hanya boleh berhenti ditanyakan, tidak dihapus.` }); continue; }
    if (e.type !== o.type) out.push({ key: o.key, code: "lock_type", text: `Jenis "${o.label}" tidak boleh berubah.` });
    if (o.type === "scale" && ((e.min ?? 1) !== (o.min ?? 1) || (e.max ?? 5) !== (o.max ?? 5))) out.push({ key: o.key, code: "lock_scale", text: `Rentang skala "${o.label}" tidak boleh berubah.` });
    for (const opt of o.options ?? []) {
      const now = e.options?.find((x) => x.value === opt.value);
      if (!now) out.push({ key: o.key, code: "lock_option", text: `Pilihan "${optionText(opt)}" di "${o.label}" hilang.` });
      else if (now.score !== opt.score) out.push({ key: o.key, code: "lock_score", text: `Skor pilihan "${optionText(opt)}" di "${o.label}" tidak boleh berubah.` });
    }
  }
  return out;
}

/** Masalah yang menahan simpan: hanya yang BARU dibanding definisi tersimpan. */
export function blockingProblems(original: SurveyQuestion[], edited: SurveyQuestion[], period: string, refs: SurveyRefs): { blocking: Problem[]; existing: Problem[] } {
  const id = (p: Problem) => `${p.key ?? ""}:${p.code}`;
  const had = new Set(definitionProblems(original, period, refs).map(id));
  const after = definitionProblems(edited, period, refs);
  return {
    blocking: [...lockViolations(original, edited), ...after.filter((p) => !had.has(id(p)))],
    existing: after.filter((p) => had.has(id(p))),
  };
}

/* ─── Ringkasan perubahan (untuk konfirmasi simpan) ─── */

const short = (s: string, n = 100) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function describeChanges(original: SurveyQuestion[], edited: SurveyQuestion[], period: string): string[] {
  const out: string[] = [];
  const before = new Map(original.map((q) => [q.key, q]));
  for (const q of edited) {
    const o = before.get(q.key);
    const name = `"${short(q.label)}"`;
    if (!o) { if (isAsked(q, period)) out.push(`Pertanyaan baru: ${name}`); continue; }
    const wasAsked = isAsked(o, period), asked = isAsked(q, period);
    if (wasAsked && !asked) { out.push(`Tidak ditanyakan lagi: ${name}`); continue; }
    if (!wasAsked && asked) { out.push(`Ditanyakan lagi: ${name}`); continue; }
    if (!asked) continue;
    if (o.label !== q.label) out.push(`Teks diubah: "${short(o.label)}" → ${name}`);
    if (!!o.required !== !!q.required) out.push(`${name} ${q.required ? "jadi wajib diisi" : "tidak wajib lagi"}`);
    if (sectionOf(o) !== sectionOf(q)) out.push(`${name} pindah ke bagian "${sectionOf(q)}"`);
    if ((o.help ?? "") !== (q.help ?? "") || (o.minLabel ?? "") !== (q.minLabel ?? "") || (o.maxLabel ?? "") !== (q.maxLabel ?? "")) out.push(`Keterangan ${name} diubah`);
    if (JSON.stringify(o.showIf ?? null) !== JSON.stringify(q.showIf ?? null)) out.push(`Syarat tampil ${name} diubah`);
    const oldOpts = new Map((o.options ?? []).map((x) => [x.value, x]));
    for (const opt of q.options ?? []) {
      const prev = oldOpts.get(opt.value);
      if (!prev) { out.push(`Pilihan baru di ${name}: "${optionText(opt)}"`); continue; }
      if (isOffered(prev, period) && !isOffered(opt, period)) out.push(`Pilihan "${optionText(prev)}" di ${name} tidak ditawarkan lagi`);
      else if (!isOffered(prev, period) && isOffered(opt, period)) out.push(`Pilihan "${optionText(opt)}" di ${name} ditawarkan lagi`);
      else if (optionText(prev) !== optionText(opt)) out.push(`Pilihan "${optionText(prev)}" di ${name} diubah jadi "${optionText(opt)}"`);
    }
    const oldOrder = (o.options ?? []).map((x) => x.value).filter((v) => q.options?.some((y) => y.value === v));
    const newOrder = (q.options ?? []).map((x) => x.value).filter((v) => oldOpts.has(v));
    if (oldOrder.join("\u0000") !== newOrder.join("\u0000")) out.push(`Urutan pilihan di ${name} diubah`);
  }
  const askedOrder = (qs: SurveyQuestion[]) => normalizeOrder(qs, period).filter((q) => isAsked(q, period)).map((q) => q.key);
  const common = new Set(askedOrder(original).filter((k) => askedOrder(edited).includes(k)));
  if (askedOrder(original).filter((k) => common.has(k)).join("\u0000") !== askedOrder(edited).filter((k) => common.has(k)).join("\u0000")) out.push("Urutan pertanyaan diubah");
  return out;
}

/* ─── Baca & simpan ─── */

export interface QuestionsVersion { questions: SurveyQuestion[]; updatedAt: string | null }

/** Definisi terbaru langsung dari database (bukan dari cache halaman), plus penanda versinya. */
export async function loadQuestionsVersion(surveyId: string): Promise<QuestionsVersion> {
  if (!supabase) throw new Error("Belum terhubung ke penyimpanan cloud.");
  const { data, error } = await supabase.from("pi_surveys").select("questions, updated_at").eq("id", surveyId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Survei tidak ditemukan.");
  return { questions: (data.questions ?? []) as SurveyQuestion[], updatedAt: (data.updated_at as string | null) ?? null };
}

/**
 * Simpan hanya bila definisi di database masih versi yang dibuka editor. Kalau HR lain sudah
 * menyimpan duluan, tidak ada yang ditimpa: `conflict` = muat ulang lalu ulangi perubahannya.
 */
export async function saveQuestions(surveyId: string, questions: SurveyQuestion[], base: string | null): Promise<{ error?: string; conflict?: boolean; updatedAt?: string }> {
  if (!supabase) return { error: "Belum terhubung ke penyimpanan cloud." };
  const now = new Date().toISOString();
  let q = supabase.from("pi_surveys").update({ questions, updated_at: now }).eq("id", surveyId);
  q = base === null ? q.is("updated_at", null) : q.eq("updated_at", base);
  const { data, error } = await q.select("updated_at");
  if (error) return { error: error.message };
  if (data?.length) return { updatedAt: (data[0].updated_at as string) ?? now };
  // Tidak ada baris yang berubah: versinya sudah berganti, atau akun ini tidak boleh mengubah survei.
  const fresh = await loadQuestionsVersion(surveyId).catch(() => null);
  if (fresh && fresh.updatedAt === base) return { error: "Akun ini tidak punya hak mengubah pertanyaan survei (khusus HR)." };
  return { conflict: true };
}
