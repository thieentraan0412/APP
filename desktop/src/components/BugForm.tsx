import { useEffect, useRef, useState, type CSSProperties } from "react";
import { columnName, fillFields, resolveFills, usesAi, type BugColumn, type BugRow } from "../lib/bugsheet";
import { rewriteBug } from "../lib/api";
import { AiReview, type Review } from "./AiReview";

interface Props {
  columns: BugColumn[];
  values: Record<string, string>;
  /** Mọi dòng bug đang lưu — nguồn giá trị để AI tự điền ô trống. */
  rows: BugRow[];
  link: string;
  /** Nội dung đang hiện đã nằm trong clipboard / sheet rồi (chưa sửa gì thêm từ lúc copy). */
  copied: boolean;
  onEdit: (colId: string, value: string) => void;
  onCopy: () => void;
  /** Đưa bản AI viết vào form (một hoặc nhiều cột cùng lúc). */
  onApply: (cells: Record<string, string>) => void;
  /** null = AI đang tắt trên máy này → không hiện nút. */
  ai: { gemini: boolean; fill: boolean; nearlyOut: boolean } | null;
  /** Vừa gọi AI xong (được hay không) → số lượt đã dùng đổi. */
  onAiUsed: () => void;
}

// Form nhập bug hiện ngay dưới thanh link sau khi lưu ảnh / video. Các ô xếp theo đúng thứ tự cột
// trong sheet. Không có nút Lưu: gõ tới đâu lưu tới đó, rời màn hình lúc nào cũng không mất.
// Bên gọi đặt `key={id}` để mỗi ảnh / video mới là một form mới (con trỏ nhảy lại vào ô trống đầu).
export function BugForm({ columns, values, rows, link, copied, onEdit, onCopy, onApply, ai, onAiUsed }: Props) {
  const boxRef = useRef<HTMLElement>(null);

  // Ô đang mở rộng để thấy hết nội dung. Bấm chuột thì đợi tới lúc nhả mới mở, không thì ô chạy khỏi
  // con trỏ giữa cú bấm và chữ bị bôi đen.
  const [openId, setOpenId] = useState<string | null>(null);
  const pointerRef = useRef(false);
  const fits = (el: HTMLTextAreaElement) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1;
  function openField(c: BugColumn, el: HTMLTextAreaElement) {
    if (openId !== c.id) setOpenId(c.kind === "long" || !fits(el) ? c.id : null);
  }

  // AI viết lại: chờ → xem hai bản → chọn. Form không đổi chữ nào cho tới khi bấm "Dùng bản mới".
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const callRef = useRef<AbortController | null>(null);
  useEffect(() => () => callRef.current?.abort(), []); // rời màn hình thì thôi chờ

  const aiColumns = columns.filter(usesAi);
  const filled = aiColumns.filter((c) => (values[c.id] ?? "").trim() !== "");

  async function runAi() {
    if (busy || !ai || filled.length === 0) return;
    const sent = Object.fromEntries(filled.map((c) => [c.id, values[c.id].trim()]));
    const blanks = ai.fill ? fillFields(columns, rows, values) : [];
    const asked = blanks.filter((f) => f.values.length > 0);
    const ctrl = new AbortController();
    callRef.current = ctrl;
    setBusy(true);
    setReview(null);
    setAiError(null);
    try {
      const r = await rewriteBug(
        filled.map((c) => ({ id: c.id, text: sent[c.id], multiline: c.kind === "long", layout: c.aiLayout.trim() })),
        asked.map((f) => ({ name: f.name, options: f.labels })),
        ai.gemini,
        ctrl.signal
      );
      if (ctrl.signal.aborted) return;
      const picks = blanks.map((f) => {
        const i = asked.indexOf(f);
        return i < 0 ? null : f.values[r.picks?.[i] ?? -1] ?? null;
      });
      const fills = resolveFills(columns, rows, values, blanks, picks);
      const ids = Object.keys(fills);
      setReview({
        provider: r.provider,
        sent: { ...sent, ...Object.fromEntries(ids.map((id) => [id, ""])) },
        draft: { ...r.results, ...Object.fromEntries(ids.map((id) => [id, fills[id].value])) },
        picked: Object.fromEntries([...Object.keys(sent), ...ids].map((id) => [id, true])),
        fills,
      });
    } catch (err) {
      if (!ctrl.signal.aborted) setAiError(err instanceof Error ? err.message : String(err));
    } finally {
      if (callRef.current === ctrl) {
        callRef.current = null;
        setBusy(false);
      }
      if (!ctrl.signal.aborted) onAiUsed();
    }
  }

  function cancelAi() {
    callRef.current?.abort();
    callRef.current = null;
    setBusy(false);
  }

  // Vào thẳng ô trống đầu tiên, bỏ qua các cột đã điền sẵn.
  useEffect(() => {
    const fields = boxRef.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-bug-field]");
    if (fields?.length) (Array.from(fields).find((f) => !f.value) ?? fields[0]).focus({ preventScroll: true });
  }, []);

  return (
    <section
      ref={boxRef}
      className={"bug-form" + (review ? " bug-form--review" : "")}
      aria-label="Nhập bug để dán vào Excel"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          onCopy();
        } else if (e.key === "Escape") {
          // Esc ở màn này là "về trang chính" — đang gõ dở thì chỉ thoát khỏi ô nhập.
          e.stopPropagation();
          (e.target as HTMLElement).blur();
        }
      }}
    >
      <div className="bug-fields" style={{ "--n": columns.reduce((n, c) => n + (c.kind === "long" ? 2 : 1), 0) } as CSSProperties}>
        {columns.map((c, i) => {
          const id = `bug-field-${c.id}`;
          return (
            <div key={c.id} className={"bug-field" + (c.kind === "long" ? " bug-field--long" : "") + (openId === c.id ? " bug-field--open" : "")}>
              <label htmlFor={id}>{columnName(c, i)}</label>
              {c.kind === "link" ? (
                <input id={id} className="bug-input" readOnly value={link} title="App tự điền link vừa lưu" />
              ) : (
                <textarea
                  id={id}
                  data-bug-field
                  spellCheck={false}
                  className="bug-input"
                  rows={1}
                  value={values[c.id] ?? ""}
                  onChange={(e) => {
                    // Cột một dòng: dán đoạn có xuống dòng vào thì nối lại bằng dấu cách.
                    onEdit(c.id, c.kind === "long" ? e.target.value : e.target.value.replace(/\r?\n/g, " "));
                    if (openId !== c.id && !fits(e.target)) setOpenId(c.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && c.kind !== "long") e.preventDefault();
                  }}
                  onPointerDown={() => { pointerRef.current = true; }}
                  onFocus={(e) => { if (!pointerRef.current) openField(c, e.currentTarget); }}
                  onClick={(e) => { pointerRef.current = false; openField(c, e.currentTarget); }}
                  onBlur={(e) => {
                    pointerRef.current = false;
                    // Bấm sang nút hay ô khác thì chưa thu: thu lúc này là nút trượt khỏi con trỏ, mất cú bấm.
                    if (!e.relatedTarget) setOpenId(null);
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
      {aiError && <p className="ai-note ai-note--error" role="alert">⚠ {aiError}</p>}
      {review && (
        <AiReview
          columns={columns}
          values={values}
          review={review}
          onChange={setReview}
          onApply={(cells) => { onApply(cells); setReview(null); }}
          onAgain={runAi}
          onClose={() => setReview(null)}
        />
      )}
      <div className="bug-form-foot">
        <span className="hint" role="status">
          {busy
            ? "AI đang viết lại… bạn vẫn gõ tiếp được"
            : ai?.nearlyOut && aiColumns.length > 0
              ? "Sắp hết lượt AI hôm nay"
              : "Tự lưu vào Danh sách bug khi bạn nhập"}
        </span>
        {ai && aiColumns.length > 0 && !review && (busy ? (
          <button className="bug-ai-btn" onClick={cancelAi}><span className="ai-spin" aria-hidden />Huỷ viết lại</button>
        ) : (
          <button
            className="bug-ai-btn"
            disabled={filled.length === 0}
            onClick={runAi}
            title={filled.length === 0
              ? `Hãy nhập ${aiColumns.map((c) => `“${columnName(c, columns.indexOf(c))}”`).join(" hoặc ")} trước`
              : "Sửa cho gọn, đúng chính tả. Bạn xem trước rồi mới thay"}
          >
            Viết lại bằng AI
          </button>
        ))}
        <button className="primary" onClick={onCopy} title={`Copy rồi dán vào ô ở cột “${columnName(columns[0], 0)}” trong Excel / Google Sheets (Ctrl+Enter)`}>
          {copied ? "Đã copy dòng ✓" : "Copy dòng cho Excel"}
        </button>
      </div>
    </section>
  );
}
