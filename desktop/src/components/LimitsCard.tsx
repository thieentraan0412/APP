import { useEffect, useRef, useState } from "react";
import { patchServerSettings, type LimitValues, type ServerSettings } from "../lib/api";

interface Props {
  settings: ServerSettings | null;
  loading: boolean;
  onReload: () => void;
  onSaved: (next: ServerSettings) => void;
  /** Vào từ nút "Tăng giới hạn" → cuộn tới đây và đặt con trỏ vào ô dung lượng. */
  focusR2: boolean;
}

type Key = keyof LimitValues;
const FIELDS: { key: Key; label: string; unit: string; note?: string }[] = [
  { key: "cfNeurons", label: "Cloudflare: neuron mỗi ngày", unit: "neuron", note: "0 = không dùng Cloudflare AI" },
  { key: "cfTokens", label: "Cloudflare: token mỗi ngày", unit: "token", note: "0 = không dùng Cloudflare AI" },
  { key: "r2Bytes", label: "Dung lượng lưu trên R2", unit: "GB" },
];

const GaugeIcon = (
  <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 14l4-4M3.5 18a10 10 0 1 1 17 0" />
  </svg>
);

const num = (n: number) => new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(n);
const show = (key: Key, value: number) => num(key === "r2Bytes" ? value / 1e9 : value);

/** Chữ trong ô → số gửi lên; null = không phải số. 400000 và 400.000 như nhau; GB nhận 9,5 và 9.5. */
function parse(key: Key, raw: string): number | null {
  const s = raw.trim();
  if (key === "r2Bytes") return /^\d+([.,]\d{1,2})?$/.test(s) ? Math.round(Number(s.replace(",", ".")) * 1e9) : null;
  return /^(\d+|\d{1,3}(\.\d{3})+)$/.test(s) ? Number(s.replace(/\./g, "")) : null;
}

const toDraft = (v: LimitValues): Record<Key, string> => ({
  cfNeurons: show("cfNeurons", v.cfNeurons), cfTokens: show("cfTokens", v.cfTokens), r2Bytes: show("r2Bytes", v.r2Bytes),
});

export function LimitsCard({ settings, loading, onReload, onSaved, focusR2 }: Props) {
  const [draft, setDraft] = useState<Record<Key, string> | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const r2Ref = useRef<HTMLInputElement>(null);
  const ready = settings !== null && draft !== null; // ô nhập chỉ có mặt khi đủ cả hai

  // Chỉ điền ô khi chưa có gì: số mới tải về không được đè lên thứ đang gõ dở.
  useEffect(() => {
    if (settings) setDraft((d) => d ?? toDraft(settings.values));
  }, [settings]);
  useEffect(() => {
    if (!focusR2 || !ready) return;
    cardRef.current?.scrollIntoView({ block: "center" });
    r2Ref.current?.focus({ preventScroll: true });
  }, [focusR2, ready]);

  const head = (
    <div className="settings-card-head">
      <div className="settings-card-icon">{GaugeIcon}</div>
      <div className="settings-card-heading">
        <h3 className="settings-card-title">Giới hạn sử dụng</h3>
        <p className="settings-card-desc">
          Áp dụng cho mọi máy. Chạm mức nào thì máy chủ dừng phần đó: hết lượt AI thì chờ ngày mới, đầy kho
          thì không nhận thêm ảnh / video. Ảnh, video và link đã có không bị ảnh hưởng.
        </p>
      </div>
    </div>
  );

  if (!settings || !draft) {
    return (
      <section className="settings-card" ref={cardRef}>
        {head}
        <div className="settings-card-actions">
          <span className="settings-hint">{loading ? "Đang tải giới hạn…" : "Chưa đọc được giới hạn từ máy chủ."}</span>
          {!loading && <button onClick={onReload}>Thử lại</button>}
        </div>
      </section>
    );
  }

  const { values, ranges, canEdit } = settings;
  const errorOf = (key: Key): string | null => {
    const { min, max } = ranges[key];
    const range = `từ ${show(key, min)} đến ${show(key, max)}`;
    if (!draft[key].trim()) return `Hãy nhập một số ${range}`;
    const n = parse(key, draft[key]);
    if (n === null) return key === "r2Bytes" ? `Chỉ nhập số, ví dụ 9 hoặc 9,5 (${range})` : `Chỉ nhập số nguyên, ví dụ 400.000 (${range})`;
    return n < min || n > max ? `Phải ${range}` : null;
  };
  const invalid = FIELDS.some((f) => errorOf(f.key) !== null);
  const changed = FIELDS.filter((f) => parse(f.key, draft[f.key]) !== values[f.key]);

  async function save() {
    if (!canEdit || saving || invalid || changed.length === 0) return;
    setSaving(true);
    setMessage(null);
    try {
      const next = await patchServerSettings(Object.fromEntries(changed.map((f) => [f.key, parse(f.key, draft![f.key])!])));
      onSaved(next);
      setDraft(toDraft(next.values));
      setMessage({ text: "Đã lưu, áp dụng ngay cho mọi máy" });
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : String(err), error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="settings-card" ref={cardRef}>
      {head}
      <div className="settings-card-body">
        {FIELDS.map(({ key, label, unit, note }) => {
          const error = errorOf(key);
          const id = `limit-${key}`;
          const used = key === "r2Bytes" ? `đang dùng ${num(settings.r2Used / 1e9)} GB` : note;
          return (
            <div className="setting-row limit-row" key={key}>
              <span>
                <label className="setting-label" htmlFor={id}>{label}</label>
                <span className="setting-sub">{show(key, ranges[key].min)} – {show(key, ranges[key].max)}{used && ` · ${used}`}</span>
              </span>
              <span className="limit-field">
                <span className="limit-input">
                  <input
                    id={id}
                    ref={key === "r2Bytes" ? r2Ref : undefined}
                    className="bug-input"
                    type="text"
                    inputMode={key === "r2Bytes" ? "decimal" : "numeric"}
                    autoComplete="off"
                    readOnly={!canEdit}
                    aria-invalid={error !== null}
                    aria-describedby={error ? `${id}-error` : undefined}
                    value={draft[key]}
                    onChange={(e) => { setMessage(null); setDraft({ ...draft, [key]: e.target.value }); }}
                    onBlur={() => {
                      const n = parse(key, draft[key]);
                      if (n !== null) setDraft((d) => d && { ...d, [key]: show(key, n) });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") save();
                      else if (e.key === "Escape") {
                        e.stopPropagation();
                        setDraft({ ...draft, [key]: show(key, values[key]) });
                      }
                    }}
                  />
                  <span className="limit-unit">{unit}</span>
                </span>
                {error && <span className="limit-error" id={`${id}-error`}>⚠ {error}</span>}
              </span>
            </div>
          );
        })}
      </div>
      <div className="settings-card-footer">
        {canEdit ? (
          <>
            <button className="primary" disabled={saving || invalid || changed.length === 0} onClick={save}>{saving ? "Đang lưu…" : "Lưu"}</button>
            <button
              disabled={saving}
              onClick={() => {
                setDraft(toDraft({ cfNeurons: ranges.cfNeurons.default, cfTokens: ranges.cfTokens.default, r2Bytes: ranges.r2Bytes.default }));
                setMessage({ text: "Đã điền mức mặc định, bấm Lưu để áp dụng" });
              }}
            >
              Khôi phục mặc định
            </button>
            <span role="status" className={message?.error ? "limit-error" : "settings-hint"}>
              {message?.text ?? (changed.length > 0 && !invalid ? "Chưa lưu" : "")}
            </span>
          </>
        ) : (
          <span className="settings-hint">Chỉ chủ hệ thống đổi được các mức này.</span>
        )}
      </div>
    </section>
  );
}
