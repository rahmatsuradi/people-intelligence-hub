import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { build360, questionsForPeriod, targets360, validateSubmission, type SurveyQuestion } from "./pulse";
import {
  add360Block, addOption, addQuestion, archiveBlockers, archiveQuestion, blockingProblems, definitionProblems, describeChanges, describeShowIf,
  editorView, lockViolations, missing360Targets, moveQuestion, moveSection, newKey, normalizeOrder, removeOption, renameSection, reofferOption,
  restoreQuestion, setOptionScore, setOptionText, showIfCandidates, updateQuestion,
} from "./survey-editor";

const P = "2026-12-01";
/** Definisi asli Pulse Lencir (sama dengan yang ada di database Lencir per 4 Des 2026). */
const lencir = (): SurveyQuestion[] => {
  const sql = readFileSync(new URL("../../../supabase/lencir-pulse-survey.sql", import.meta.url), "utf-8");
  return JSON.parse(/\$q\$([\s\S]*?)\$q\$/.exec(sql)![1]) as SurveyQuestion[];
};
const REFS = { headline: ["happiness", "stress_freq", "hr_contact"], segments: ["divisi", "tenure"] };
const q = (qs: SurveyQuestion[], key: string) => qs.find((x) => x.key === key)!;

describe("definisi asli Lencir", () => {
  it("lolos pemeriksaan dan urutannya sudah sama dengan formulir", () => {
    const def = lencir();
    expect(definitionProblems(def, P, REFS)).toEqual([]);
    expect(normalizeOrder(def, P)).toEqual(def);
    expect(describeChanges(def, normalizeOrder(def, P), P)).toEqual([]);
  });

  it("bagian = langkah formulir; pertanyaan arsip terpisah dan tidak dipindah", () => {
    const v = editorView(lencir(), P);
    expect(v.sections.map((s) => s.name)).toEqual(["Tentang kamu", "Kondisimu bulan ini", "Yang memengaruhi kerjamu", "Tindak lanjut", "Apresiasi", "Engagement"]);
    expect(v.inactive.map((x) => x.key)).toContain("appreciated_names_team");
    expect(v.inactive.every((x) => x.reason === "Tidak ditanyakan lagi")).toBe(true);
  });
});

describe("mengubah tulisan", () => {
  it("teks, wajib, dan keterangan berubah tanpa menyentuh kunci; tercatat di ringkasan perubahan", () => {
    const def = lencir();
    const ed = updateQuestion(def, "appreciated_names", { label: "Siapa rekan yang ingin kamu apresiasi? (dalam atau luar divisi)", required: true, help: "Boleh lebih dari satu nama" }, P);
    expect(q(ed, "appreciated_names").key).toBe("appreciated_names");
    expect(blockingProblems(def, ed, P, REFS).blocking).toEqual([]);
    expect(describeChanges(def, ed, P)).toEqual([
      'Teks diubah: "Siapa rekan yang ingin kamu apresiasi? (boleh satu divisi atau divisi lain)" → "Siapa rekan yang ingin kamu apresiasi? (dalam atau luar divisi)"',
      '"Siapa rekan yang ingin kamu apresiasi? (dalam atau luar divisi)" jadi wajib diisi',
      'Keterangan "Siapa rekan yang ingin kamu apresiasi? (dalam atau luar divisi)" diubah',
    ]);
  });

  it("isian kosong dibuang dari definisi, bukan disimpan sebagai teks kosong", () => {
    const ed = updateQuestion(lencir(), "wish_next", { help: "  ", required: false }, P);
    expect(q(ed, "wish_next")).not.toHaveProperty("help");
    expect(q(ed, "wish_next")).not.toHaveProperty("required");
  });

  it("pindah bagian: pertanyaan ikut dikelompokkan ke bagian barunya", () => {
    const ed = updateQuestion(lencir(), "wish_next", { section: "Apresiasi" }, P);
    expect(editorView(ed, P).sections.find((s) => s.name === "Apresiasi")!.keys).toEqual(["appreciated_names", "appreciate_reason", "wish_next"]);
    expect(describeChanges(lencir(), ed, P)).toContain('"Satu hal yang paling ingin kamu kami bantu atau ubah bulan depan?" pindah ke bagian "Apresiasi"');
  });

  it("ganti nama bagian mengganti semua pertanyaannya", () => {
    const ed = renameSection(lencir(), "Engagement", "Kegiatan bersama", P);
    expect(editorView(ed, P).sections.at(-1)).toEqual({ name: "Kegiatan bersama", keys: ["engagement_activity", "engagement_other", "engagement_time"] });
    expect(q(ed, "training_wish").section).toBe("Arsip"); // arsip tidak ikut
  });
});

describe("pilihan jawaban", () => {
  it("pilihan lama: hanya tulisannya yang berubah, nilainya tetap (jawaban lama tetap cocok)", () => {
    const def = lencir();
    const ed = setOptionText(def, def, "divisi", "Operasional", "Operasional & Gudang");
    expect(q(ed, "divisi").options!.find((o) => o.value === "Operasional")).toEqual({ value: "Operasional", label: "Operasional & Gudang" });
    expect(describeChanges(def, ed, P)).toEqual(['Pilihan "Operasional" di "Dari divisi apa kamu?" diubah jadi "Operasional & Gudang"']);
    expect(setOptionText(ed, def, "divisi", "Operasional", "Operasional")).toEqual(def); // label sama dengan nilai = dibuang
  });

  it("hapus pilihan lama = tidak ditawarkan mulai bulan ini; pilihan baru dihapus betulan", () => {
    const def = lencir();
    let ed = removeOption(def, def, "engagement_time", "Sabtu", P);
    expect(q(ed, "engagement_time").options!.find((o) => o.value === "Sabtu")!.until).toBe("2026-11-01");
    expect(questionsForPeriod([q(ed, "engagement_time")], P)[0].options!.map((o) => o.value)).toEqual(["Hari Jumat Sore", "Setelah Jam Kerja"]);
    expect(questionsForPeriod([q(ed, "engagement_time")], "2026-11-01")[0].options).toHaveLength(3); // bulan lalu tidak berubah
    expect(describeChanges(def, ed, P)).toEqual(['Pilihan "Sabtu" di "Waktu pelaksanaan yang paling nyaman untuk mengikuti kegiatan engagement?" tidak ditawarkan lagi']);
    expect(reofferOption(ed, "engagement_time", "Sabtu")).toEqual(def);

    ed = addOption(def, "engagement_time", "Minggu pagi");
    expect(q(ed, "engagement_time").options!.at(-1)).toEqual({ value: "Minggu pagi" });
    ed = setOptionText(ed, def, "engagement_time", "Minggu pagi", "Minggu siang");
    expect(q(ed, "engagement_time").options!.at(-1)).toEqual({ value: "Minggu siang" });
    expect(removeOption(ed, def, "engagement_time", "Minggu siang", P)).toEqual(def);
  });

  it("pertanyaan berskor (bahagia 1–4): pilihan baru wajib diberi skor, skor lama terkunci", () => {
    const def = lencir();
    let ed = addOption(def, "happiness", "Biasa saja");
    expect(blockingProblems(def, ed, P, REFS).blocking.map((p) => p.code)).toEqual(["missing_score"]);
    ed = setOptionScore(ed, def, "happiness", "Biasa saja", 2.5);
    expect(blockingProblems(def, ed, P, REFS).blocking).toEqual([]);
    expect(setOptionScore(ed, def, "happiness", "Bahagia", 9)).toEqual(ed); // skor tersimpan tidak bisa diubah
  });

  it("pertanyaan pilihan butuh minimal 2 pilihan yang ditawarkan", () => {
    const def = lencir();
    let ed = removeOption(def, def, "hr_contact", "Ya", P);
    expect(blockingProblems(def, ed, P, REFS).blocking.map((p) => p.code)).toEqual(["few_options"]);
    ed = addOption(ed, "hr_contact", "tidak");
    expect(blockingProblems(def, ed, P, REFS).blocking.map((p) => p.code)).toContain("dup_option");
  });
});

describe("menambah pertanyaan", () => {
  it("kunci baru tidak pernah sama dengan kunci mana pun, termasuk pertanyaan arsip", () => {
    expect(newKey("Siapa rekan?", ["q_siapa_rekan"])).toBe("q_siapa_rekan_2");
    expect(newKey("Énergi & fokus!!", [])).toBe("q_energi_fokus");
    expect(newKey("", [])).toBe("q_baru");
  });

  it("masuk di akhir bagiannya; pilihan baru wajib diisi dulu sebelum bisa disimpan", () => {
    const def = lencir();
    const { questions, key } = addQuestion(def, { label: "Rekan dari divisi mana?", type: "choice", section: "Apresiasi" }, P);
    expect(editorView(questions, P).sections.find((s) => s.name === "Apresiasi")!.keys.at(-1)).toBe(key);
    expect(blockingProblems(def, questions, P, REFS).blocking.map((p) => p.code)).toEqual(["few_options"]);
    const ok = addOption(addOption(questions, key, "Satu divisi"), key, "Divisi lain");
    expect(blockingProblems(def, ok, P, REFS).blocking).toEqual([]);
    expect(describeChanges(def, ok, P)).toEqual(['Pertanyaan baru: "Rekan dari divisi mana?"']);
  });

  it("pertanyaan baru dengan syarat tampil diterima formulir server seperti pertanyaan lama", () => {
    const def = lencir();
    const added = addQuestion(def, { label: "Rekan dari divisi mana?", type: "choice", section: "Apresiasi" }, P);
    const key = added.key;
    let questions = added.questions;
    questions = addOption(addOption(questions, key, "Satu divisi"), key, "Divisi lain");
    expect(showIfCandidates(questions, key, P).map((x) => x.key)).toContain("appreciated_names");
    questions = updateQuestion(questions, key, { showIf: { key: "appreciated_names" }, required: true }, P);
    expect(describeShowIf(q(questions, key), questions)).toBe('Hanya tampil bila "Siapa rekan yang ingin kamu apresiasi? (boleh satu divisi atau divisi lain)" diisi');
    const base = Object.fromEntries(def.filter((x) => x.required && !x.hidden).map((x) => [x.key, x.type === "scale" ? 4 : x.options![0].value]));
    expect(validateSubmission({ questions }, { ...base, appreciated_names: "Rina", [key]: "Divisi lain" }).answers[key]).toBe("Divisi lain");
    expect(validateSubmission({ questions }, { ...base, appreciated_names: "Rina" }).errors).toEqual(["Rekan dari divisi mana? wajib diisi"]);
    expect(validateSubmission({ questions }, base).errors).toEqual([]); // tidak menyebut nama = tidak ditanya
  });

  it("jenis bisa diganti selama belum tersimpan", () => {
    const { questions, key } = addQuestion(lencir(), { label: "Nilai kantor", type: "choice", section: "Engagement" }, P);
    const s = updateQuestion(questions, key, { type: "scale" }, P);
    expect(q(s, key)).toMatchObject({ type: "scale", min: 1, max: 5 });
    expect(q(s, key)).not.toHaveProperty("options");
  });
});

describe("berhenti menanyakan & menanyakan lagi", () => {
  it("angka utama, pengelompok, dan syarat tampil pertanyaan lain tidak bisa diarsipkan", () => {
    const def = lencir();
    expect(archiveBlockers(def, "happiness", REFS, P)).toEqual([
      "Dipakai sebagai angka utama di dashboard.",
      'Menjadi syarat tampil pertanyaan lain: "Apa saja yang membuatmu senang bulan ini?". Ubah syarat itu dulu.',
    ]);
    expect(archiveBlockers(def, "divisi", REFS, P)).toEqual(["Dipakai untuk mengelompokkan hasil (rincian per kelompok)."]);
    expect(archiveBlockers(def, "appreciated_names", REFS, P)[0]).toMatch(/^Menjadi syarat tampil pertanyaan lain: "Apresiasi untuk hal apa\?"/);
    expect(archiveBlockers(def, "engagement_time", REFS, P)).toEqual([]);
  });

  it("pertanyaan tersimpan disembunyikan (jawaban lama tetap terbaca); pertanyaan baru dihapus", () => {
    const def = lencir();
    const ed = archiveQuestion(def, def, "engagement_time");
    expect(q(ed, "engagement_time").hidden).toBe(true);
    expect(ed).toHaveLength(def.length);
    expect(describeChanges(def, ed, P)).toEqual(['Tidak ditanyakan lagi: "Waktu pelaksanaan yang paling nyaman untuk mengikuti kegiatan engagement?"']);
    const { questions, key } = addQuestion(def, { label: "x", type: "text", section: "Engagement" }, P);
    expect(archiveQuestion(questions, def, key)).toEqual(def);
  });

  it("menanyakan lagi pertanyaan arsip: kembali ke bagian terakhir formulir, bukan ke langkah bernama Arsip", () => {
    const def = lencir();
    const ed = restoreQuestion(def, "training_wish", P);
    expect(q(ed, "training_wish")).not.toHaveProperty("hidden");
    expect(q(ed, "training_wish").section).toBe("Engagement");
    expect(editorView(ed, P).sections.map((s) => s.name)).not.toContain("Arsip");
    expect(describeChanges(def, ed, P)).toEqual(['Ditanyakan lagi: "Pelatihan apa yang ingin kamu ikuti untuk mendukung pengembangan diri dan pekerjaanmu?"']);
  });

  it("kelompok jabatan diisi sistem, tidak bisa dimunculkan di formulir", () => {
    const def = [...lencir(), { key: "jabatan", label: "Kelompok jabatan", type: "text", hidden: true } as SurveyQuestion];
    expect(restoreQuestion(def, "jabatan", P)).toEqual(def);
    expect(editorView(def, P).inactive.at(-1)).toEqual({ key: "jabatan", reason: "Diisi otomatis dari data karyawan" });
  });

  it("daftar lama yang berakhir (until) tetap di tempatnya saat urutan diubah", () => {
    const old: SurveyQuestion = { key: "old_q", label: "Pertanyaan lama", type: "text", section: "Tentang kamu", until: "2026-10-01" };
    const def = [lencir()[0], old, ...lencir().slice(1)];
    const ed = moveSection(def, "Engagement", -1, P);
    expect(ed[1]).toEqual(old);
    expect(editorView(def, P).inactive.find((x) => x.key === "old_q")!.reason).toBe("Terakhir ditanyakan Oktober 2026");
  });
});

describe("urutan & syarat tampil", () => {
  it("anak tidak boleh diletakkan sebelum induknya (server memeriksa berurutan)", () => {
    const def = lencir();
    const ed = moveQuestion(def, "appreciate_reason", -1, P);
    expect(editorView(ed, P).sections.find((s) => s.name === "Apresiasi")!.keys).toEqual(["appreciate_reason", "appreciated_names"]);
    expect(blockingProblems(def, ed, P, REFS).blocking.map((p) => p.code)).toEqual(["showif_order"]);
  });

  it("geser di ujung bagian tidak melompat ke bagian lain", () => {
    const def = lencir();
    expect(moveQuestion(def, "tenure", -1, P)).toEqual(def);
    expect(moveQuestion(def, "divisi", 1, P)).toEqual(def);
  });

  it("geser bagian mengubah urutan langkah dan tercatat", () => {
    const def = lencir();
    const ed = moveSection(def, "Engagement", -1, P);
    expect(editorView(ed, P).sections.map((s) => s.name).slice(-2)).toEqual(["Engagement", "Apresiasi"]);
    expect(describeChanges(def, ed, P)).toEqual(["Urutan pertanyaan diubah"]);
    expect(blockingProblems(def, ed, P, REFS).blocking).toEqual([]);
  });

  it("syarat tampil dengan pilihan yang tidak ada / kosong ditahan", () => {
    const def = lencir();
    expect(blockingProblems(def, updateQuestion(def, "happy_reasons", { showIf: { key: "happiness", in: ["Senang"] } }, P), P, REFS).blocking.map((p) => p.code)).toEqual(["showif_value"]);
    expect(blockingProblems(def, updateQuestion(def, "happy_reasons", { showIf: { key: "happiness", in: [] } }, P), P, REFS).blocking.map((p) => p.code)).toEqual(["showif_empty"]);
  });
});

describe("keanehan lama di database tidak memblokir perubahan lain", () => {
  // Pulse Rica Rico: gerbang "appreciate" sengaja disembunyikan, jadi pertanyaan nama tidak pernah tampil.
  const rica = (): SurveyQuestion[] => [
    { key: "happiness", label: "Bahagia?", type: "choice", required: true, options: [{ value: "Ya", score: 2 }, { value: "Tidak", score: 1 }] },
    { key: "appreciate", label: "Ada yang ingin diapresiasi?", type: "choice", hidden: true, options: [{ value: "Ya" }, { value: "Tidak" }] },
    { key: "appreciated_names", label: "Rekan yang diapresiasi", type: "text", showIf: { key: "appreciate", in: ["Ya"] } },
  ];
  const refs = { headline: ["happiness"], segments: [] };

  it("dicatat sebagai catatan, walau teks pertanyaannya ikut diubah", () => {
    const def = rica();
    const ed = updateQuestion(def, "appreciated_names", { label: "Siapa yang ingin kamu apresiasi?" }, P);
    const r = blockingProblems(def, ed, P, refs);
    expect(r.blocking).toEqual([]);
    expect(r.existing.map((p) => p.code)).toEqual(["showif_inactive"]);
  });

  it("dan bisa dibereskan dengan menghapus syaratnya", () => {
    const def = rica();
    const ed = updateQuestion(def, "appreciated_names", { showIf: undefined }, P);
    expect(q(ed, "appreciated_names")).not.toHaveProperty("showIf");
    expect(blockingProblems(def, ed, P, refs)).toEqual({ blocking: [], existing: [] });
  });
});

describe("penjaga terakhir", () => {
  it("jenis, rentang skala, pilihan, dan skor tersimpan tidak boleh berubah; pertanyaan tidak boleh hilang", () => {
    const def = lencir();
    const changed = def.filter((x) => x.key !== "wish_next").map((x) =>
      x.key === "divisi" ? { ...x, type: "multi" as const }
      : x.key === "drv_beban" ? { ...x, max: 10 }
      : x.key === "happiness" ? { ...x, options: x.options!.slice(1).map((o, i) => (i === 0 ? { ...o, score: 5 } : o)) }
      : x);
    expect(lockViolations(def, changed).map((p) => p.code).sort()).toEqual(["lock_missing", "lock_option", "lock_scale", "lock_score", "lock_type"]);
  });
});

describe("360: bagian penilaian untuk orang baru", () => {
  const scale = (key: string, label: string, name: string): SurveyQuestion =>
    ({ key, label, type: "scale", min: 1, max: 5, required: true, section: `Penilaian untuk ${name}`, showIf: { key: "rater", notIn: [name] } });
  // Nama fiktif. SPV B punya butir paling lengkap dan baru mulai Oktober.
  const def = (): SurveyQuestion[] => [
    { key: "rater", label: "Nama kamu", type: "choice", required: true, section: "Penilai",
      options: ["Leader", "SPV A", "SPV B", "SPV Baru", "SPV Keluar"].map((value) => ({ value, ...(value === "SPV Keluar" ? { until: "2026-09-01" } : {}) })) },
    scale("p1_teamwork", "Kerja sama SPV A", "SPV A"),
    { ...scale("p8_teamwork", "Kerja sama SPV B", "SPV B"), since: "2026-10-01" },
    { ...scale("p8_integrity", "Apakah SPV B jujur?", "SPV B"), since: "2026-10-01" },
    { key: "closing", label: "Catatan", type: "text", section: "Penutup" },
  ];

  it("mendeteksi yang ada di daftar penilai tapi belum dinilai; Leader dan yang keluar tidak dihitung", () => {
    expect(missing360Targets(def(), P, "Leader")).toEqual(["SPV Baru"]);
  });

  it("menyalin bagian terlengkap dengan kunci baru, nama diganti, sebelum bagian penutup", () => {
    const ed = add360Block(def(), "SPV Baru", P, ["b9"]);
    expect(ed.map((x) => x.key)).toEqual(["rater", "p1_teamwork", "p8_teamwork", "p8_integrity", "p10_teamwork", "p10_integrity", "closing"]);
    expect(q(ed, "p10_integrity")).toEqual({ ...scale("p10_integrity", "Apakah SPV Baru jujur?", "SPV Baru") });
    expect(blockingProblems(def(), ed, P, { headline: [], segments: [] }).blocking).toEqual([]);
    expect(missing360Targets(ed, P, "Leader")).toEqual([]);
    expect(add360Block(ed, "SPV Baru", P)).toEqual(ed);
  });

  it("orang baru tidak ditanya soal dirinya, dan nilainya muncul di rapor tanpa mengubah pengaturan", () => {
    const ed = add360Block(def(), "SPV Baru", P);
    expect(validateSubmission({ questions: ed }, { rater: "SPV Baru" }).errors.join()).not.toMatch(/SPV Baru/);
    expect(validateSubmission({ questions: ed }, { rater: "SPV A" }).errors.join()).toMatch(/SPV Baru/);
    const config = { targets: { b1: "SPV A" } };
    const out = build360({ ...config, targets: targets360(config, ed) }, [{ period: P, respondent_name: null, answers: { rater: "SPV A", p9_teamwork: 4 } }], ["teamwork"], []);
    expect(out.targets.map((t) => [t.name, t.periods[P].avg])).toEqual([["SPV Baru", 4]]);
  });
});
