"use client";

/* Tab "Daftar pertanyaan": semua orang melihat isi formulir apa adanya; HR bisa mengubahnya langsung.
   Aturan yang menjaga jawaban lama ada di src/lib/rr/survey-editor.ts (diuji) — komponen ini hanya
   merangkai. Perubahan dikumpulkan dulu sebagai draf, bisa dicoba lewat "Lihat formulir", lalu
   disimpan sekaligus setelah ringkasan perubahannya dikonfirmasi. */

import { useEffect, useMemo, useState } from "react";
import { Button, Card, Label, cn, inputClass } from "@/components/app-shell";
import { toast } from "@/components/toast";
import { SurveyForm, type SurveyFormData } from "@/components/survei/survey-form";
import { confirmDialog, promptDialog } from "@/lib/dialog";
import { periodLabel, questionsForPeriod, surveyPrivacyNote, type QuestionType, type Survey, type SurveyQuestion } from "@/lib/rr/pulse";
import {
  SYSTEM_KEYS, TYPE_LABEL, add360Block, addOption, addQuestion, archiveBlockers, archiveQuestion, blockingProblems, describeChanges, describeShowIf,
  editorView, isAsked, isOffered, loadQuestionsVersion, missing360Targets, moveOption, moveQuestion, moveSection, normalizeOrder, optionText, removeOption,
  renameSection, reofferOption, restoreQuestion, saveQuestions, sectionOf, setOptionScore, setOptionText, showIfCandidates, updateQuestion,
  usesScores, type QuestionsVersion, type SurveyRefs,
} from "@/lib/rr/survey-editor";

const badge = "rounded-full px-2 py-0.5 text-[11px] font-medium";
const tone = {
  slate: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  blue: "bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300",
  amber: "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  green: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
};

interface Props {
  survey: Survey;
  canEdit: boolean;
  /** Bulan yang dinilai oleh link terbuka terbaru, atau link berikutnya bila belum ada yang terbuka. */
  period: string;
  openLink: { period: string; answered: number } | null;
  onSaved: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

export function QuestionEditor({ survey, canEdit, period, openLink, onSaved, onDirtyChange }: Props) {
  const [base, setBase] = useState<QuestionsVersion | null>(null);
  const [draft, setDraft] = useState<SurveyQuestion[]>(survey.questions);
  const [loadError, setLoadError] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  /** Versi di database sudah berganti sejak editor dibuka (HR lain menyimpan duluan). */
  const [stale, setStale] = useState(false);
  const refs: SurveyRefs = useMemo(() => ({ headline: survey.headline ?? [], segments: survey.segments ?? [] }), [survey]);

  // HR menyunting dari versi terbaru di database (bukan cache halaman), lengkap dengan penanda versinya.
  const fetchBase = () => {
    loadQuestionsVersion(survey.id)
      .then((v) => { setLoadError(""); setBase(v); setDraft(v.questions); setOpenKey(null); setStale(false); })
      .catch((e: Error) => setLoadError(e.message));
  };
  // Owner hanya melihat: cukup definisi yang sudah dimuat halaman (state awal `draft`).
  useEffect(() => {
    if (canEdit) fetchBase();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [survey.id, canEdit]);

  const original = base?.questions ?? survey.questions;
  // Dibandingkan dalam urutan formulir: definisi lama yang urutannya acak tidak dianggap "berubah".
  const dirty = canEdit && !!base && JSON.stringify(normalizeOrder(draft, period)) !== JSON.stringify(normalizeOrder(base.questions, period));
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const view = useMemo(() => editorView(draft, period), [draft, period]);
  const byKey = useMemo(() => new Map(draft.map((q) => [q.key, q])), [draft]);
  const savedByKey = useMemo(() => new Map(original.map((q) => [q.key, q])), [original]);
  const problems = useMemo(() => blockingProblems(original, draft, period, refs), [original, draft, period, refs]);
  const changes = useMemo(() => (dirty ? describeChanges(original, normalizeOrder(draft, period), period) : []), [dirty, original, draft, period]);
  const askedCount = view.sections.reduce((n, s) => n + s.keys.length, 0);
  const sectionNames = view.sections.map((s) => s.name);
  const edit = (f: (qs: SurveyQuestion[]) => SurveyQuestion[]) => setDraft((qs) => f(qs));
  const unrated = canEdit && survey.config.kind === "360" ? missing360Targets(draft, period, survey.config.leader) : [];

  const addBlock = (name: string) => {
    edit((qs) => add360Block(qs, name, period, Object.keys(survey.config.targets ?? {})));
    toast(`Bagian "Penilaian untuk ${name}" dibuat. Belum disimpan — cek dulu, lalu klik "Simpan perubahan".`);
  };

  const add = async (section: string | null) => {
    let name = section;
    if (name === null) {
      name = await promptDialog("Nama langkah baru (judul bagian di formulir), mis. \"Apresiasi\"");
      if (!name?.trim()) return;
    }
    const label = await promptDialog(`Tulis pertanyaan baru untuk langkah "${name.trim()}"`);
    if (!label?.trim()) return;
    const r = addQuestion(draft, { label: label.trim(), type: "choice", section: name.trim() }, period);
    setDraft(r.questions);
    setOpenKey(r.key);
  };

  const rename = async (from: string) => {
    const to = await promptDialog(`Ganti nama langkah "${from}" menjadi:`, from);
    if (to?.trim() && to.trim() !== from) edit((qs) => renameSection(qs, from, to, period));
  };

  const archive = (q: SurveyQuestion) => {
    edit((qs) => archiveQuestion(qs, original, q.key));
    setOpenKey(null);
    toast(savedByKey.has(q.key) ? "Pertanyaan tidak akan ditanyakan lagi (jawaban lamanya tetap tersimpan). Belum disimpan." : "Pertanyaan baru dibuang.");
  };

  const reloadLatest = async () => {
    if (!(await confirmDialog("Muat versi terbaru yang sudah tersimpan? Perubahanmu yang belum tersimpan akan dibuang — catat dulu bila perlu.", { yes: "Muat versi terbaru", danger: true }))) return;
    fetchBase();
  };

  const discard = async () => {
    if (!(await confirmDialog("Buang semua perubahan yang belum disimpan?", { yes: "Buang perubahan", danger: true }))) return;
    setDraft(base!.questions);
    setOpenKey(null);
  };

  const save = async () => {
    if (!base) return;
    if (problems.blocking.length) { toast(`Belum bisa disimpan: ${problems.blocking[0].text}`, "error"); return; }
    const final = normalizeOrder(draft, period);
    const list = changes.slice(0, 12).map((c) => `• ${c}`).join("\n") + (changes.length > 12 ? `\n• …dan ${changes.length - 12} perubahan lain` : "");
    const when = openLink
      ? `Link ${periodLabel(openLink.period)} sedang terbuka${openLink.answered ? ` (${openLink.answered} orang sudah mengisi dengan versi lama)` : ""}. Perubahan langsung berlaku untuk pengisi berikutnya.`
      : `Berlaku mulai link ${periodLabel(period)}.`;
    if (!(await confirmDialog(`Simpan ${changes.length} perubahan?\n\n${list}\n\n${when}`, { yes: "Simpan", danger: false }))) return;
    setSaving(true);
    const r = await saveQuestions(survey.id, final, base.updatedAt);
    setSaving(false);
    if (r.error) { toast(`Gagal menyimpan: ${r.error}`, "error"); return; }
    if (r.conflict) {
      setStale(true);
      toast("Tidak tersimpan: pertanyaan survei ini baru saja diubah di tempat lain. Muat versi terbaru, lalu ulangi perubahanmu.", "error");
      return;
    }
    setBase({ questions: final, updatedAt: r.updatedAt ?? null });
    setDraft(final);
    setOpenKey(null);
    toast("Pertanyaan disimpan");
    onSaved();
  };

  const previewData: SurveyFormData = useMemo(() => ({
    title: survey.title, description: survey.description, periodLabel: periodLabel(period), closesAt: null,
    questions: questionsForPeriod(draft.filter((q) => !q.hidden), period),
    outlets: [], privacyNote: surveyPrivacyNote(survey.config), contactNote: survey.config.contactNote ?? null,
  }), [survey, draft, period]);

  if (canEdit && loadError) {
    return <Card><p className="text-sm text-red-700 dark:text-red-300">Gagal memuat pertanyaan: {loadError}</p><Button size="sm" className="mt-3" onClick={() => { setLoadError(""); fetchBase(); }}>Coba lagi</Button></Card>;
  }
  if (canEdit && !base) return <Card><p className="text-sm text-slate-500">Memuat pertanyaan…</p></Card>;

  const numberOf = new Map(view.sections.flatMap((s) => s.keys).map((k, i) => [k, i + 1]));
  return (
    <div className={cn("space-y-4", dirty && "pb-28")}>
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-2xl">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Isi formulir {survey.title}</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {askedCount} pertanyaan dalam {view.sections.length + 1} langkah (langkah 1 = nama & kontak).{" "}
              {openLink
                ? <>Link <b>{periodLabel(openLink.period)}</b> sedang terbuka — perubahan yang disimpan langsung berlaku untuk pengisi berikutnya.</>
                : <>Berlaku untuk link berikutnya ({periodLabel(period)}).</>}
            </p>
            {canEdit && <p className="mt-1 text-xs text-slate-500">Jawaban lama aman: pertanyaan yang dihapus hanya berhenti ditanyakan, pilihan yang dihapus hanya berhenti ditawarkan, dan kunci jawabannya tidak pernah berubah.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setPreview(true)}>Lihat formulir</Button>
            {canEdit && <Button size="sm" variant="primary" onClick={() => add(null)}>+ Langkah baru</Button>}
          </div>
        </div>
        {canEdit && problems.existing.length > 0 && (
          <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            <p className="font-medium">Catatan dari pengaturan yang sudah ada:</p>
            <ul className="mt-1 list-disc pl-4">{problems.existing.map((p) => <li key={`${p.key}:${p.code}`}>{p.text}</li>)}</ul>
          </div>
        )}
      </Card>

      {unrated.length > 0 && (
        <Card className="border-amber-200 dark:border-amber-900">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">Belum punya bagian penilaian</p>
          <p className="mt-0.5 text-xs text-slate-500">Nama ini ada di daftar penilai, jadi bisa mengisi, tapi belum bisa dinilai. Tombol di bawah menyalin pertanyaan penilaian untuk orang tersebut.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {unrated.map((name) => <Button key={name} size="sm" onClick={() => addBlock(name)}>+ Buat penilaian untuk {name}</Button>)}
          </div>
        </Card>
      )}

      {view.sections.map((sec, si) => (
        <Card key={sec.name}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Langkah {si + 2} · {sec.name}</h3>
            {canEdit && (
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => edit((qs) => moveSection(qs, sec.name, -1, period))} disabled={si === 0} aria-label={`Naikkan langkah ${sec.name}`}>↑</Button>
                <Button size="sm" variant="ghost" onClick={() => edit((qs) => moveSection(qs, sec.name, 1, period))} disabled={si === view.sections.length - 1} aria-label={`Turunkan langkah ${sec.name}`}>↓</Button>
                <Button size="sm" variant="ghost" onClick={() => rename(sec.name)}>Ganti nama</Button>
              </div>
            )}
          </div>
          <ol className="mt-3 space-y-3">
            {sec.keys.map((k, qi) => {
              const q = byKey.get(k)!;
              const saved = savedByKey.get(k);
              const state = !saved ? "Baru" : JSON.stringify(saved) !== JSON.stringify(q) ? "Diubah" : null;
              const isOpen = canEdit && openKey === k;
              return (
                <li key={k} className={cn("rounded-lg border p-3", isOpen ? "border-blue-300 bg-blue-50/40 dark:border-blue-800 dark:bg-blue-950/20" : "border-slate-200 dark:border-slate-800",
                  problems.blocking.some((p) => p.key === k) && "border-red-300 dark:border-red-800")}>
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 w-6 shrink-0 text-right text-xs tabular-nums text-slate-400">{numberOf.get(k)}.</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{q.label || <span className="text-red-600">(teks pertanyaan kosong)</span>}{q.required && <span className="text-red-600"> *</span>}</p>
                      <QuestionFacts q={q} questions={draft} refs={refs} period={period} state={state} />
                    </div>
                    {canEdit && !isOpen && (
                      <div className="flex shrink-0 gap-1">
                        <Button size="sm" variant="ghost" onClick={() => edit((qs) => moveQuestion(qs, k, -1, period))} disabled={qi === 0} aria-label="Naikkan">↑</Button>
                        <Button size="sm" variant="ghost" onClick={() => edit((qs) => moveQuestion(qs, k, 1, period))} disabled={qi === sec.keys.length - 1} aria-label="Turunkan">↓</Button>
                        <Button size="sm" onClick={() => setOpenKey(k)}>Ubah</Button>
                      </div>
                    )}
                  </div>
                  {isOpen && (
                    <EditPanel q={q} saved={saved} draft={draft} original={original} period={period} refs={refs} sectionNames={sectionNames}
                      edit={edit} onArchive={() => archive(q)} onClose={() => setOpenKey(null)} />
                  )}
                </li>
              );
            })}
          </ol>
          {canEdit && <Button size="sm" variant="ghost" className="mt-3" onClick={() => add(sec.name)}>+ Tambah pertanyaan di langkah ini</Button>}
        </Card>
      ))}

      {view.inactive.length > 0 && (
        <Card>
          <button type="button" className="text-sm font-semibold text-slate-700 dark:text-slate-200" onClick={() => setShowInactive((v) => !v)} aria-expanded={showInactive}>
            {showInactive ? "▾" : "▸"} Tidak ditanyakan lagi ({view.inactive.length})
          </button>
          <p className="text-xs text-slate-500">Jawaban lamanya tetap tersimpan dan tetap terbaca di laporan bulan-bulan sebelumnya.</p>
          {showInactive && (
            <ul className="mt-3 space-y-2">
              {view.inactive.map(({ key, reason }) => {
                const q = byKey.get(key)!;
                return (
                  <li key={key} className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/50">
                    <div className="min-w-0">
                      <p className="text-sm text-slate-700 dark:text-slate-200">{q.label}</p>
                      <p className="text-[11px] text-slate-500">{TYPE_LABEL[q.type]} · {reason}{savedByKey.has(key) && isAsked(savedByKey.get(key)!, period) ? " · belum disimpan" : ""}</p>
                    </div>
                    {canEdit && !SYSTEM_KEYS.includes(key) && <Button size="sm" onClick={() => edit((qs) => restoreQuestion(qs, key, period))}>Tanyakan lagi</Button>}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}

      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-8px_24px_rgba(15,23,42,.08)] backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 text-xs">
              <p className="font-semibold text-slate-800 dark:text-slate-100">{changes.length} perubahan belum disimpan</p>
              {stale
                ? <p className="text-red-700 dark:text-red-300">Pertanyaan ini sudah diubah di tempat lain sejak kamu membukanya. Muat versi terbaru, lalu ulangi perubahanmu.</p>
                : problems.blocking.length > 0
                ? <p className="text-red-700 dark:text-red-300">Perbaiki dulu: {problems.blocking[0].text}{problems.blocking.length > 1 ? ` (+${problems.blocking.length - 1} lagi)` : ""}</p>
                : <p className="text-slate-500">Coba dulu lewat &ldquo;Lihat formulir&rdquo; sebelum menyimpan.</p>}
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setPreview(true)}>Lihat formulir</Button>
              <Button size="sm" variant="ghost" onClick={discard}>Batalkan</Button>
              {stale && <Button size="sm" onClick={reloadLatest}>Muat versi terbaru</Button>}
              <Button size="sm" variant="primary" onClick={save} disabled={saving || stale || problems.blocking.length > 0}>{saving ? "Menyimpan…" : "Simpan perubahan"}</Button>
            </div>
          </div>
        </div>
      )}

      {preview && (
        <div role="dialog" aria-modal="true" aria-label="Pratinjau formulir" className="fixed inset-0 z-40 overflow-y-auto bg-slate-900/60 px-3 py-6" onMouseDown={(e) => { if (e.target === e.currentTarget) setPreview(false); }}>
          <div className="mx-auto max-w-md rounded-2xl bg-slate-50 p-3 dark:bg-slate-950">
            <div className="mb-3 flex items-center justify-between gap-2 px-1">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">Pratinjau seperti di HP pengisi{dirty ? " — termasuk perubahan yang belum disimpan" : ""}. Tidak ada yang dikirim.</p>
              <Button size="sm" onClick={() => setPreview(false)}>Tutup</Button>
            </div>
            <SurveyForm token="pratinjau" preview={previewData} />
          </div>
        </div>
      )}
    </div>
  );
}

/** Ringkasan satu pertanyaan: jenis, pilihan, syarat tampil, dan dipakai di mana. */
function QuestionFacts({ q, questions, refs, period, state }: { q: SurveyQuestion; questions: SurveyQuestion[]; refs: SurveyRefs; period: string; state: string | null }) {
  const [all, setAll] = useState(false);
  const offered = (q.options ?? []).filter((o) => isOffered(o, period));
  const shown = all ? offered : offered.slice(0, 10);
  const cond = describeShowIf(q, questions);
  return (
    <div className="mt-1 space-y-1.5">
      <div className="flex flex-wrap gap-1">
        <span className={cn(badge, tone.slate)}>{TYPE_LABEL[q.type]}</span>
        {state && <span className={cn(badge, state === "Baru" ? tone.green : tone.blue)}>{state} · belum disimpan</span>}
        {refs.headline.includes(q.key) && <span className={cn(badge, tone.amber)}>Angka utama{q.kpiLabel ? `: ${q.kpiLabel}` : ""}</span>}
        {!refs.headline.includes(q.key) && q.kpiLabel && <span className={cn(badge, tone.amber)}>Dashboard: {q.kpiLabel}</span>}
        {refs.segments.includes(q.key) && <span className={cn(badge, tone.amber)}>Pengelompok hasil</span>}
        {q.quarterly && <span className={cn(badge, tone.slate)}>Hanya Mar/Jun/Sep/Des</span>}
        {q.since && q.since > period && <span className={cn(badge, tone.slate)}>Mulai {periodLabel(q.since)}</span>}
        {q.until && <span className={cn(badge, tone.slate)}>Sampai {periodLabel(q.until)}</span>}
        {q.suggest === "outlets" && <span className={cn(badge, tone.slate)}>Saran: daftar outlet</span>}
      </div>
      {q.help && <p className="text-xs text-slate-500">{q.help}</p>}
      {(q.type === "choice" || q.type === "multi") && (
        <div className="flex flex-wrap gap-1">
          {shown.map((o) => <span key={o.value} className="rounded-md border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300">{optionText(o)}</span>)}
          {offered.length > shown.length && <button type="button" className="text-[11px] text-blue-600 hover:underline" onClick={() => setAll(true)}>+{offered.length - shown.length} lainnya</button>}
        </div>
      )}
      {q.type === "scale" && <p className="text-[11px] text-slate-500">{q.min ?? 1} = {q.minLabel ?? "sangat rendah"} … {q.max ?? 5} = {q.maxLabel ?? "sangat tinggi"}</p>}
      {cond && <p className="text-[11px] text-slate-500">↳ {cond}</p>}
    </div>
  );
}

function EditPanel({ q, saved, draft, original, period, refs, sectionNames, edit, onArchive, onClose }: {
  q: SurveyQuestion; saved: SurveyQuestion | undefined; draft: SurveyQuestion[]; original: SurveyQuestion[]; period: string; refs: SurveyRefs;
  sectionNames: string[]; edit: (f: (qs: SurveyQuestion[]) => SurveyQuestion[]) => void; onArchive: () => void; onClose: () => void;
}) {
  const [newOpt, setNewOpt] = useState("");
  const [newScore, setNewScore] = useState("");
  const isNew = !saved;
  const patch = (p: Parameters<typeof updateQuestion>[2]) => edit((qs) => updateQuestion(qs, q.key, p, period));
  const blockers = archiveBlockers(draft, q.key, refs, period);
  const candidates = showIfCandidates(draft, q.key, period);
  const parent = q.showIf ? draft.find((x) => x.key === q.showIf!.key) : undefined;
  const scored = usesScores(q);
  const savedValues = new Set(saved?.options?.map((o) => o.value) ?? []);
  const listId = `bagian-${q.key}`;

  const addOpt = () => {
    const text = newOpt.trim();
    if (!text) return;
    if ((q.options ?? []).some((o) => optionText(o).toLowerCase() === text.toLowerCase() || o.value.toLowerCase() === text.toLowerCase())) { toast("Pilihan itu sudah ada", "error"); return; }
    const score = newScore.trim() === "" ? undefined : Number(newScore.replace(",", "."));
    if (scored && (score === undefined || Number.isNaN(score))) { toast("Pertanyaan ini memakai skor — isi skor pilihan baru", "error"); return; }
    edit((qs) => addOption(qs, q.key, text, score));
    setNewOpt(""); setNewScore("");
  };

  const setParent = (key: string) => {
    if (!key) { patch({ showIf: undefined }); return; }
    const p = draft.find((x) => x.key === key)!;
    patch({ showIf: p.type === "text" ? { key } : { key, in: [] } });
  };
  const toggleCond = (value: string) => {
    const cur = q.showIf?.in ?? [];
    patch({ showIf: { key: q.showIf!.key, in: cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value] } });
  };

  return (
    <div className="mt-3 space-y-4 border-t border-slate-200 pt-3 dark:border-slate-800">
      <div>
        <Label htmlFor={`label-${q.key}`}>Teks pertanyaan</Label>
        <textarea id={`label-${q.key}`} className={inputClass} rows={2} value={q.label} autoFocus onChange={(e) => patch({ label: e.target.value })} />
        {q.type === "multi" && <p className="mt-1 text-[11px] text-slate-500">Untuk membatasi jumlah pilihan, tulis &ldquo;pilih maksimal 3&rdquo; di teks pertanyaan — formulir dan server membacanya dari situ.</p>}
        {(refs.headline.includes(q.key) || q.kpiLabel) && <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">Pertanyaan ini dipakai di dashboard. Tulisan boleh dirapikan, tapi jangan ubah maknanya supaya tren bulan ke bulan tetap sebanding.</p>}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label>Jenis jawaban</Label>
          {isNew
            ? <select className={inputClass} value={q.type} onChange={(e) => patch({ type: e.target.value as QuestionType })}>
                {(Object.keys(TYPE_LABEL) as QuestionType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
              </select>
            : <p className="text-sm text-slate-700 dark:text-slate-200">{TYPE_LABEL[q.type]} <span className="block text-[11px] text-slate-500">Tidak bisa diganti: jawaban lama memakai jenis ini. Buat pertanyaan baru bila perlu jenis lain.</span></p>}
        </div>
        <div>
          <Label htmlFor={listId}>Langkah (bagian formulir)</Label>
          <input id={listId} list={`${listId}-list`} className={inputClass} value={sectionOf(q)} onChange={(e) => patch({ section: e.target.value })} />
          <datalist id={`${listId}-list`}>{sectionNames.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
        <div>
          <Label>Wajib diisi?</Label>
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <input type="checkbox" checked={!!q.required} onChange={(e) => patch({ required: e.target.checked })} /> Ya, wajib
          </label>
        </div>
      </div>

      <div>
        <Label htmlFor={`help-${q.key}`}>Keterangan kecil di bawah pertanyaan (boleh kosong)</Label>
        <input id={`help-${q.key}`} className={inputClass} value={q.help ?? ""} onChange={(e) => patch({ help: e.target.value })} />
      </div>

      {(q.type === "choice" || q.type === "multi") && (
        <div>
          <Label>Pilihan jawaban</Label>
          <ul className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
            {(q.options ?? []).map((o, i) => {
              const offered = isOffered(o, period);
              const isSaved = savedValues.has(o.value);
              return (
                <li key={`${i}:${isSaved ? o.value : i}`} className="flex flex-wrap items-center gap-1.5">
                  {offered ? (
                    <input className={cn(inputClass, "min-w-0 flex-1")} value={optionText(o)} aria-label={`Pilihan ${i + 1}`}
                      onChange={(e) => edit((qs) => setOptionText(qs, original, q.key, o.value, e.target.value))} />
                  ) : (
                    <span className="min-w-0 flex-1 truncate px-1 text-sm text-slate-400 line-through">{optionText(o)}</span>
                  )}
                  {scored && (isSaved || !offered
                    ? <span className="w-16 text-center text-[11px] text-slate-500">skor {o.score ?? "–"}</span>
                    : <input className={cn(inputClass, "w-16")} inputMode="decimal" aria-label="Skor" value={o.score ?? ""} onChange={(e) => edit((qs) => setOptionScore(qs, original, q.key, o.value, e.target.value === "" ? undefined : Number(e.target.value.replace(",", "."))))} />)}
                  {offered ? (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => edit((qs) => moveOption(qs, q.key, o.value, -1))} disabled={i === 0} aria-label="Naikkan pilihan">↑</Button>
                      <Button size="sm" variant="ghost" onClick={() => edit((qs) => moveOption(qs, q.key, o.value, 1))} disabled={i === (q.options?.length ?? 0) - 1} aria-label="Turunkan pilihan">↓</Button>
                      <Button size="sm" variant="ghost" onClick={() => edit((qs) => removeOption(qs, original, q.key, o.value, period))} title={isSaved ? "Tidak ditawarkan lagi; jawaban lama tetap terbaca" : "Buang pilihan baru"}>Hapus</Button>
                    </>
                  ) : (
                    <Button size="sm" onClick={() => edit((qs) => reofferOption(qs, q.key, o.value))}>Tawarkan lagi</Button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <input className={cn(inputClass, "min-w-0 flex-1")} placeholder="Pilihan baru…" value={newOpt} onChange={(e) => setNewOpt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addOpt(); } }} />
            {scored && <input className={cn(inputClass, "w-16")} inputMode="decimal" placeholder="skor" aria-label="Skor pilihan baru" value={newScore} onChange={(e) => setNewScore(e.target.value)} />}
            <Button size="sm" onClick={addOpt}>Tambah</Button>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">Pilihan yang sudah pernah dipakai tidak benar-benar dihapus — hanya tidak ditawarkan lagi, supaya jawaban lama tetap terbaca.{scored ? " Skor dipakai menghitung rata-rata; skor pilihan lama terkunci." : ""}</p>
        </div>
      )}

      {q.type === "scale" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label>Angka terkecil & artinya</Label>
            <div className="flex gap-1.5">
              <input className={cn(inputClass, "w-16")} type="number" value={q.min ?? 1} disabled={!isNew} onChange={(e) => patch({ min: Number(e.target.value) })} aria-label="Angka terkecil" />
              <input className={inputClass} value={q.minLabel ?? ""} placeholder="sangat rendah" onChange={(e) => patch({ minLabel: e.target.value })} aria-label="Arti angka terkecil" />
            </div>
          </div>
          <div>
            <Label>Angka terbesar & artinya</Label>
            <div className="flex gap-1.5">
              <input className={cn(inputClass, "w-16")} type="number" value={q.max ?? 5} disabled={!isNew} onChange={(e) => patch({ max: Number(e.target.value) })} aria-label="Angka terbesar" />
              <input className={inputClass} value={q.maxLabel ?? ""} placeholder="sangat tinggi" onChange={(e) => patch({ maxLabel: e.target.value })} aria-label="Arti angka terbesar" />
            </div>
          </div>
          {!isNew && <p className="text-[11px] text-slate-500 sm:col-span-2">Rentang angka terkunci supaya nilai bulan-bulan lalu tetap sebanding.</p>}
        </div>
      )}

      <div>
        <Label>Siapa yang ditanya?</Label>
        {q.showIf?.notIn ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">{describeShowIf(q, draft)} <span className="block text-[11px] text-slate-500">Aturan khusus survei ini; tidak bisa diubah di sini.</span></p>
        ) : (
          <>
            <select className={inputClass} value={q.showIf?.key ?? ""} onChange={(e) => setParent(e.target.value)}>
              <option value="">Semua pengisi</option>
              {candidates.map((c) => <option key={c.key} value={c.key}>Hanya bila menjawab: {c.label.slice(0, 80)}</option>)}
              {q.showIf && !candidates.some((c) => c.key === q.showIf!.key) && <option value={q.showIf.key}>{parent?.label ?? q.showIf.key} (tidak berlaku)</option>}
            </select>
            {parent && parent.type !== "text" && q.showIf && (
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                {(parent.options ?? []).filter((o) => isOffered(o, period)).map((o) => (
                  <label key={o.value} className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-200">
                    <input type="checkbox" checked={q.showIf?.in?.includes(o.value) ?? false} onChange={() => toggleCond(o.value)} /> {optionText(o)}
                  </label>
                ))}
              </div>
            )}
            {parent?.type === "text" && <p className="mt-1 text-[11px] text-slate-500">Muncul bila pertanyaan itu diisi.</p>}
          </>
        )}
      </div>

      <div className="flex flex-wrap items-start justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
        <div className="max-w-md">
          <Button size="sm" variant="danger" onClick={onArchive} disabled={blockers.length > 0}>{isNew ? "Buang pertanyaan" : "Hapus dari formulir"}</Button>
          {blockers.length > 0
            ? <ul className="mt-1 list-disc pl-4 text-[11px] text-slate-500">{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
            : !isNew && <p className="mt-1 text-[11px] text-slate-500">Hanya berhenti ditanyakan; jawaban lamanya tetap tersimpan.</p>}
        </div>
        <Button size="sm" variant="primary" onClick={onClose}>Selesai</Button>
      </div>
    </div>
  );
}
