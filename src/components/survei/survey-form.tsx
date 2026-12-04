"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isValidContact, isVisible, maxChoicesOf, type AnswerValue, type SurveyQuestion } from "@/lib/rr/pulse";
import { clearDraft, draftKey, fitAnswers, loadDraft, saveDraft, type SurveyDraft } from "@/lib/rr/survey-draft";

export interface SurveyFormData {
  title: string; description: string | null; periodLabel: string; closesAt: string | null; questions: SurveyQuestion[];
  outlets?: string[]; privacyNote?: string; contactNote?: string | null;
}

const NET_ERROR = "Formulir belum terbuka. Periksa koneksi lalu coba lagi.";
const closeDate = (iso: string) => new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const hasContent = (d: SurveyDraft) => d.step > 0 || Object.keys(d.answers).length > 0 || !!d.name.trim() || !!d.contact.trim();

const box = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900";
const input = "w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-base text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/25 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100";

/** localStorage bisa melempar galat bila browser memblokirnya; formulir tetap harus jalan tanpa draf. */
const browserStore = (): Storage | null => { try { return window.localStorage; } catch { return null; } };

type Section = [string, SurveyQuestion[]];

// Langkah 0 = identitas; berikutnya satu bagian (section) per langkah — nyaman di HP. Bagian yang
// semua pertanyaannya gugur (360: blok diri sendiri) dilewati, bukan ditampilkan sebagai layar kosong.
// Pertanyaan yang syaratnya belum dijawab masih dihitung, supaya jumlah langkah tidak melompat.
function buildSections(questions: SurveyQuestion[], answers: Record<string, AnswerValue>): Section[] {
  const m = new Map<string, SurveyQuestion[]>();
  for (const q of questions) m.set(q.section ?? "Pertanyaan", [...(m.get(q.section ?? "Pertanyaan") ?? []), q]);
  return [...m.entries()].filter(([, qs]) => qs.some((q) => isVisible(q, answers) || (!!q.showIf && !q.hidden && answers[q.showIf.key] === undefined)));
}

/** Langkah pertama (1 = bagian pertama) yang masih punya pertanyaan wajib tanpa jawaban. */
function firstGap(sections: Section[], answers: Record<string, AnswerValue>): { step: number; keys: string[] } | null {
  for (let i = 0; i < sections.length; i++) {
    const keys = sections[i][1].filter((q) => isVisible(q, answers) && q.required && answers[q.key] === undefined).map((q) => q.key);
    if (keys.length) return { step: i + 1, keys };
  }
  return null;
}

/**
 * `preview` = pratinjau untuk HR (editor pertanyaan): formulir dibangun dari definisi yang belum
 * disimpan, tidak memanggil server, tidak menyimpan draf, langkah identitas boleh dilewati, dan
 * tombol kirim tidak mengirim apa pun.
 */
export function SurveyForm({ token, invite, preview }: { token: string; invite?: string; preview?: SurveyFormData }) {
  const [data, setData] = useState<SurveyFormData | null>(preview ?? null);
  const [loadError, setLoadError] = useState<{ text: string; retry: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [missing, setMissing] = useState<string[]>([]);
  // Pertanyaan yang jawabannya dibuang karena HR mengubah pilihannya (lihat fitAnswers).
  const [reask, setReask] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [done, setDone] = useState(false);
  const [website, setWebsite] = useState("");
  const [restored, setRestored] = useState(false);
  // Link grup: draf tidak langsung dibuka, karena HP outlet sering dipakai bergantian dan orang
  // berikutnya tidak boleh melihat nama serta jawaban orang sebelumnya.
  const [pendingDraft, setPendingDraft] = useState<SurveyDraft | null>(null);
  // Penahan klik ganda: `sending` baru berlaku setelah render, klik kedua bisa lebih cepat dari itu.
  const submitting = useRef(false);
  const key = draftKey(token, invite);

  const restore = useCallback((d: SurveyDraft) => {
    setStep(d.step);
    if (d.name) setName(d.name);
    setContact(d.contact);
    setAnswers(d.answers);
    setRestored(Object.keys(d.answers).length > 0);
  }, []);

  const formUrl = `/api/survei?token=${encodeURIComponent(token)}${invite ? `&u=${encodeURIComponent(invite)}` : ""}`;

  useEffect(() => {
    if (preview) return; // pratinjau: data sudah diisi dari awal, tidak memanggil server
    fetch(formUrl)
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!r.ok || !j) { setLoadError(j?.error ? { text: j.error, retry: r.status === 429 || r.status >= 500 } : { text: NET_ERROR, retry: true }); return; }
        setData(j);
        if (j.inviteName) setName((n) => n || j.inviteName);
        // Lanjutkan isian yang terhenti (halaman dimuat ulang saat berpindah aplikasi di HP).
        // Draf disesuaikan dulu dengan formulir terbaru: HR bisa saja mengubah pertanyaannya.
        const store = browserStore();
        const saved = store && loadDraft(store, key);
        const draft = saved && { ...saved, answers: fitAnswers(j.questions ?? [], saved.answers).answers };
        if (draft && hasContent(draft)) { if (invite) restore(draft); else setPendingDraft(draft); }
      })
      .catch(() => setLoadError({ text: NET_ERROR, retry: true }));
  }, [formUrl, invite, key, attempt, restore, preview]);

  useEffect(() => {
    if (!data || done || pendingDraft || preview) return;
    const store = browserStore();
    if (store) saveDraft(store, key, { step, name, contact, answers });
  }, [data, done, pendingDraft, preview, key, step, name, contact, answers]);

  const sections = useMemo(() => buildSections(data?.questions ?? [], answers), [data, answers]);
  const total = sections.length + 1;
  const at = Math.min(step, sections.length); // draf lama atau jawaban yang berubah bisa menyisakan langkah di luar daftar

  if (loadError) {
    return (
      <div className={box}>
        <p className="text-base text-slate-700 dark:text-slate-200">{loadError.text}</p>
        {loadError.retry && <button type="button" onClick={() => { setLoadError(null); setAttempt((n) => n + 1); }} className="mt-3 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white">Coba lagi</button>}
      </div>
    );
  }
  if (!data) return <div className={box}><p className="text-sm text-slate-500">Memuat formulir…</p></div>;
  if (done) {
    return (
      <div className={box}>
        <p className="text-lg font-semibold text-slate-900 dark:text-white">Terima kasih{name.trim() ? `, ${name.split(" ")[0]}` : ""}!</p>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{preview ? "Ini pratinjau — tidak ada jawaban yang dikirim atau disimpan." : `Jawabanmu sudah tersimpan. ${data.privacyNote ?? ""}`}</p>
      </div>
    );
  }

  if (pendingDraft) {
    return (
      <div className={box}>
        <p className="text-lg font-semibold text-slate-900 dark:text-white">{data.title} — {data.periodLabel}</p>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Ada isian yang belum selesai di HP ini. Kalau itu milikmu, lanjutkan. Kalau bukan, mulai baru.</p>
        <div className="mt-4 flex gap-3">
          <button type="button" className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            onClick={() => { restore({ ...pendingDraft, step: 0 }); setPendingDraft(null); }}>Lanjutkan isian saya</button>
          <button type="button" className="flex-1 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white"
            onClick={() => { const store = browserStore(); if (store) clearDraft(store, key); setPendingDraft(null); }}>Mulai baru</button>
        </div>
      </div>
    );
  }

  const set = (k: string, v: AnswerValue | undefined) => setAnswers((a) => {
    const n = { ...a };
    if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) delete n[k]; else n[k] = v;
    return n;
  });

  const visibleIn = (qs: SurveyQuestion[]) => qs.filter((q) => isVisible(q, answers));
  const checkStep = (): boolean => {
    if (at === 0) {
      if (preview) { setMissing([]); return true; }
      const miss = [...(name.trim().length >= 2 ? [] : ["__name"]), ...(isValidContact(contact) ? [] : ["__contact"])];
      setMissing(miss);
      return miss.length === 0;
    }
    const miss = visibleIn(sections[at - 1][1]).filter((q) => q.required && answers[q.key] === undefined).map((q) => q.key);
    setMissing(miss);
    return miss.length === 0;
  };
  const next = () => { if (checkStep()) { setStep(at + 1); window.scrollTo({ top: 0, behavior: "smooth" }); } };

  const goTo = (s: number) => { setStep(s); window.scrollTo({ top: 0, behavior: "smooth" }); };

  /**
   * Server menolak kiriman (400). Bila penyebabnya HR baru mengubah pertanyaan saat orang ini
   * sedang mengisi, muat formulir terbaru, buang jawaban yang tidak berlaku lagi, dan bawa
   * pengisi ke pertanyaan yang perlu dijawab ulang. `false` = formulirnya tidak berubah.
   */
  const refreshForm = async (): Promise<boolean> => {
    const r = await fetch(formUrl).catch(() => null);
    const j = r?.ok ? ((await r.json().catch(() => null)) as SurveyFormData | null) : null;
    if (!j?.questions || JSON.stringify(j.questions) === JSON.stringify(data.questions)) return false;
    const fit = fitAnswers(j.questions, answers);
    const secs = buildSections(j.questions, fit.answers);
    const gap = firstGap(secs, fit.answers);
    const reaskStep = secs.findIndex(([, qs]) => qs.some((q) => fit.changed.includes(q.key))) + 1;
    setData(j);
    setAnswers(fit.answers);
    setReask(fit.changed);
    setMissing(gap?.keys ?? []);
    goTo(gap?.step ?? (reaskStep || secs.length));
    setSendError("HR baru saja memperbarui formulir ini. Jawabanmu yang lain tetap ada — periksa pertanyaan yang ditandai, lalu kirim lagi.");
    return true;
  };

  const submit = async () => {
    if (submitting.current || !checkStep()) return;
    if (preview) { setDone(true); return; }
    // Semua langkah diperiksa, bukan hanya yang terakhir: draf yang dipulihkan bisa melompati
    // pertanyaan wajib yang baru ditambahkan HR di langkah sebelumnya.
    const gap = firstGap(sections, answers);
    if (gap) { setMissing(gap.keys); goTo(gap.step); setSendError("Masih ada pertanyaan wajib yang belum dijawab."); return; }
    submitting.current = true;
    setSending(true); setSendError("");
    // Hanya jawaban untuk pertanyaan yang sedang tampil yang dikirim.
    const visible = new Set(data.questions.filter((q) => isVisible(q, answers)).map((q) => q.key));
    const payload = Object.fromEntries(Object.entries(answers).filter(([k]) => visible.has(k)));
    try {
      const r = await fetch("/api/survei", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, invite, name, contact, answers: payload, website }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (r.status === 400 && (await refreshForm())) return;
        setSendError(j.error ?? "Gagal mengirim. Coba lagi.");
        return;
      }
      const store = browserStore();
      if (store) clearDraft(store, key);
      setDone(true);
    } catch {
      setSendError("Koneksi terputus. Jawabanmu masih tersimpan di sini — coba kirim lagi.");
    } finally {
      submitting.current = false;
      setSending(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className={box}>
        <p className="text-lg font-semibold text-slate-900 dark:text-white">{data.title} — {data.periodLabel}</p>
        {at === 0 && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{data.description}</p>}
        {at === 0 && data.closesAt && <p className="mt-1 text-xs font-medium text-slate-600 dark:text-slate-300">Batas pengisian: {closeDate(data.closesAt)}</p>}
        <div className="mt-3 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800"><div className="h-1.5 rounded-full bg-blue-600 transition-all" style={{ width: `${((at + 1) / total) * 100}%` }} /></div>
        <p className="mt-1 text-xs text-slate-500">Langkah {at + 1} dari {total}{at > 0 ? ` · ${sections[at - 1][0]}` : ""}</p>
        {restored && <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">Jawabanmu yang tadi dipulihkan. Lanjutkan dari sini.</p>}
      </div>

      {at === 0 ? (
        <div className={box}>
          <label className="block text-sm font-medium text-slate-800 dark:text-slate-100">Nama lengkap <span className="text-red-600">*</span></label>
          <input className={`${input} mt-1.5`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          {missing.includes("__name") && <p className="mt-1 text-xs text-red-600">Nama lengkap wajib diisi.</p>}
          {invite && <p className="mt-1 text-xs text-slate-500">Ini link pribadi. Bukan kamu? Minta link grup dari HR supaya jawabanmu tercatat atas namamu sendiri.</p>}
          <label className="mt-4 block text-sm font-medium text-slate-800 dark:text-slate-100">Email atau nomor WA <span className="text-red-600">*</span></label>
          <input className={`${input} mt-1.5`} value={contact} onChange={(e) => setContact(e.target.value)} autoComplete="email" placeholder="mis. 0812xxxx atau nama@gmail.com" />
          {data.contactNote && <p className="mt-1 text-xs text-slate-500">{data.contactNote}</p>}
          {missing.includes("__contact") && <p className="mt-1 text-xs text-red-600">Isi email atau nomor WA yang benar.</p>}
          <input className="hidden" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} aria-hidden="true" />
        </div>
      ) : (
        visibleIn(sections[at - 1][1]).map((q) => (
          <div key={q.key} className={`${box} ${missing.includes(q.key) ? "border-red-300 dark:border-red-800" : ""}`}>
            <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{q.label}{q.required && <span className="text-red-600"> *</span>}</p>
            {q.help && <p className="text-xs text-slate-500">{q.help}</p>}
            {q.type === "multi" && <p className="text-xs text-slate-400">{maxChoicesOf(q) ? `Pilih paling banyak ${maxChoicesOf(q)}` : "Boleh pilih lebih dari satu"}</p>}
            <div className="mt-3"><Field q={q} value={answers[q.key]} onChange={(v) => set(q.key, v)} suggestions={q.suggest === "outlets" ? data.outlets : undefined} /></div>
            {reask.includes(q.key) && answers[q.key] === undefined && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">Pilihan di pertanyaan ini baru saja diubah — pilih lagi.</p>}
            {missing.includes(q.key) && <p className="mt-2 text-xs text-red-600">Wajib diisi.</p>}
          </div>
        ))
      )}

      {sendError && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">{sendError}</p>}
      <div className="flex gap-3">
        {at > 0 && <button type="button" onClick={() => setStep(at - 1)} className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">Kembali</button>}
        {at < total - 1
          ? <button type="button" onClick={next} className="flex-1 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white">Lanjut</button>
          : <button type="button" onClick={submit} disabled={sending} className="flex-1 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-60">{sending ? "Mengirim…" : "Kirim jawaban"}</button>}
      </div>
    </div>
  );
}

function Field({ q, value, onChange, suggestions }: { q: SurveyQuestion; value: AnswerValue | undefined; onChange: (v: AnswerValue | undefined) => void; suggestions?: string[] }) {
  const opt = "flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left text-sm";
  const on = "border-blue-500 bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-200";
  const off = "border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200";
  if (q.type === "text" && q.suggest) {
    const list = `${q.key}-saran`;
    return (
      <>
        <input className={input} list={list} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} autoComplete="off" placeholder="Ketik lalu pilih dari daftar" />
        <datalist id={list}>{(suggestions ?? []).map((s) => <option key={s} value={s} />)}</datalist>
      </>
    );
  }
  if (q.type === "text") return <textarea className={input} rows={3} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
  if (q.type === "scale") {
    const nums: number[] = [];
    for (let i = q.min ?? 1; i <= (q.max ?? 5); i++) nums.push(i);
    return (
      <div>
        <div className="flex flex-wrap gap-2">
          {nums.map((n) => (
            <button key={n} type="button" onClick={() => onChange(n)}
              className={`h-11 min-w-11 flex-1 rounded-xl border text-sm font-medium ${value === n ? on : off}`}>{n}</button>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[11px] text-slate-400"><span>{q.min ?? 1} = {q.minLabel ?? "sangat rendah"}</span><span>{q.max ?? 5} = {q.maxLabel ?? "sangat tinggi"}</span></div>
      </div>
    );
  }
  const vals = Array.isArray(value) ? value.map(String) : value !== undefined ? [String(value)] : [];
  const max = maxChoicesOf(q);
  return (
    <div className="space-y-2">
      {(q.options ?? []).map((o) => {
        const picked = vals.includes(o.value);
        const full = !picked && max !== null && vals.length >= max; // sudah penuh: batalkan pilihan lain dulu
        return (
          <button key={o.value} type="button" disabled={full} className={`${opt} ${picked ? on : off} ${full ? "opacity-40" : ""}`}
            onClick={() => q.type === "multi"
              ? onChange(picked ? vals.filter((v) => v !== o.value) : [...vals, o.value])
              : onChange(picked ? undefined : o.value)}>
            <span className={`flex h-4 w-4 shrink-0 items-center justify-center border ${q.type === "multi" ? "rounded" : "rounded-full"} ${picked ? "border-blue-600 bg-blue-600" : "border-slate-300"}`}>
              {picked && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
            </span>
            {o.label ?? o.value}
          </button>
        );
      })}
    </div>
  );
}
