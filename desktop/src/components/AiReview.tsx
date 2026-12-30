import { useEffect, useRef } from "react";
import { columnName, type BugColumn, type FillResult } from "../lib/bugsheet";
import { missingFacts, PROVIDER_NAME } from "../lib/ai";

export interface Review {
  provider: keyof typeof PROVIDER_NAME;
  /** Nội dung lúc gửi đi, "" = ô trống được tự điền — để biết ô đã bị sửa thêm trong lúc chờ hay chưa. */
  sent: Record<string, string>;
  /** Bản AI viết, người dùng sửa thêm được. */
  draft: Record<string, string>;
  /** Cột nào sẽ được thay. */
  picked: Record<string, boolean>;
  /** Các ô đang trống được đề xuất giá trị, theo id cột. */
  fills: Record<string, FillResult>;
}

interface Props {
  columns: BugColumn[];
  values: Record<string, string>;
  review: Review;
  onChange: (next: Review) => void;
  onApply: (values: Record<string, string>) => void;
  onAgain: () => void;
  onClose: () => void;
}

// Đối chiếu bản cũ và bản AI viết. Không ô nào của form bị đổi cho tới khi bấm "Dùng bản mới".
export function AiReview({ columns, values, review, onChange, onApply, onAgain, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
    // Đang gõ ở ô khác thì không giật con trỏ đi.
    if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  }, []);

  const shown = columns.map((c, i) => ({ c, name: columnName(c, i) })).filter(({ c }) => c.id in review.sent);
  const blanks = shown.filter(({ c }) => c.id in review.fills);
  const many = shown.length > 1;
  const isStale = (id: string) => (values[id] ?? "").trim() !== review.sent[id];
  const usable = shown.filter(({ c }) => review.picked[c.id] && !isStale(c.id) && review.draft[c.id].trim() !== "");

  function apply() {
    if (usable.length > 0) onApply(Object.fromEntries(usable.map(({ c }) => [c.id, review.draft[c.id].trim()])));
  }

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="ai-review"
      role="group"
      aria-label="So sánh với bản AI viết lại"
      onKeyDown={(e) => {
        // Ctrl+Enter của form là copy dòng — ở đây mà copy thì ra bản cũ.
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.stopPropagation();
          apply();
        }
      }}
    >
      {blanks.length > 0 && (
        <div className="ai-review-col">
          <div className="ai-review-label">Ô đang trống: đề xuất từ giá trị bạn từng nhập, sửa được trước khi dùng</div>
          <div className="ai-fills">
            {blanks.map(({ c, name }) => {
              const { from, options } = review.fills[c.id];
              const draft = review.draft[c.id];
              const stale = isStale(c.id);
              const can = !stale && draft.trim() !== "";
              const setDraft = (v: string) => onChange({ ...review, draft: { ...review.draft, [c.id]: v } });
              const edited = draft !== review.fills[c.id].value;
              return (
                <div key={c.id}>
                  <label className="ai-review-name">
                    <input
                      type="checkbox"
                      checked={review.picked[c.id] && can}
                      disabled={!can}
                      onChange={(e) => onChange({ ...review, picked: { ...review.picked, [c.id]: e.target.checked } })}
                    />
                    {name}
                  </label>
                  {c.kind === "long" ? (
                    <textarea className="bug-input ai-review-new" aria-label={`Giá trị điền vào cột ${name}`} spellCheck={false} value={draft} onChange={(e) => setDraft(e.target.value)} />
                  ) : (
                    <>
                      <input className="bug-input" type="text" list={`ai-old-${c.id}`} aria-label={`Giá trị điền vào cột ${name}`} spellCheck={false} autoComplete="off" value={draft} onChange={(e) => setDraft(e.target.value)} />
                      <datalist id={`ai-old-${c.id}`}>{options.map((o) => <option key={o} value={o} />)}</datalist>
                    </>
                  )}
                  {stale ? <p className="ai-note ai-note--warn">⚠ Bạn vừa nhập ô này nên không bị thay</p>
                    : edited ? null
                    : from === "ai" ? <p className="ai-note ai-note--soft">AI chọn theo nội dung</p>
                    : from === "recent" ? <p className="ai-note ai-note--warn">⚠ AI không chắc, đây là giá trị gần nhất</p>
                    : <p className="ai-note ai-note--soft">{options.length > 0 ? "AI không chắc, hãy tự chọn" : "Chưa có giá trị cũ. Gõ một lần, lần sau app sẽ đề xuất"}</p>}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {shown.filter(({ c }) => !(c.id in review.fills)).map(({ c, name }) => {
        const stale = isStale(c.id);
        const lost = missingFacts(review.sent[c.id], review.draft[c.id]);
        const draftId = `ai-draft-${c.id}`;
        return (
          <div key={c.id} className="ai-review-col">
            {many ? (
              <label className="ai-review-name">
                <input
                  type="checkbox"
                  checked={review.picked[c.id] && !stale}
                  disabled={stale}
                  onChange={(e) => onChange({ ...review, picked: { ...review.picked, [c.id]: e.target.checked } })}
                />
                Thay cột “{name}”
              </label>
            ) : (
              <div className="ai-review-name">{name}</div>
            )}
            <div className="ai-review-pair">
              <div>
                <div className="ai-review-label">Bạn đã gõ</div>
                <div className="ai-review-old">{review.sent[c.id]}</div>
              </div>
              <div>
                <label className="ai-review-label" htmlFor={draftId}>AI viết lại (sửa được trước khi dùng)</label>
                <textarea
                  id={draftId}
                  className={"bug-input ai-review-new" + (c.kind === "long" ? "" : " ai-review-new--line")}
                  rows={1}
                  spellCheck={false}
                  value={review.draft[c.id]}
                  onChange={(e) => {
                    const v = c.kind === "long" ? e.target.value : e.target.value.replace(/\r?\n/g, " ");
                    onChange({ ...review, draft: { ...review.draft, [c.id]: v } });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && c.kind !== "long") e.preventDefault();
                  }}
                />
              </div>
            </div>
            {stale ? (
              <p className="ai-note ai-note--warn">⚠ Ô này đã đổi sau khi gửi cho AI nên không bị thay. Bấm “Viết lại lần nữa” để dùng nội dung mới.</p>
            ) : lost.length > 0 && (
              <p className="ai-note ai-note--warn">⚠ Bản mới thiếu: {lost.join(", ")}. Hãy kiểm tra trước khi dùng.</p>
            )}
          </div>
        );
      })}
      <div className="bug-form-foot">
        <span className="hint">Viết bởi {PROVIDER_NAME[review.provider]} · Kiểm tra lại trước khi dùng</span>
        <div className="ai-actions">
          <button onClick={onClose}>Giữ bản cũ</button>
          <button onClick={onAgain}>Viết lại lần nữa</button>
          <button className="primary" disabled={usable.length === 0} onClick={apply}>Dùng bản mới</button>
        </div>
      </div>
    </div>
  );
}
