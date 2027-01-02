import { Fragment, useState } from "react";
import { cellValue, columnName, isMultiline, type BugColumn, type BugRow } from "../lib/bugsheet";
import { useRewrite, type AiOptions } from "../lib/useRewrite";
import { AiReview } from "../components/AiReview";

interface Props {
  columns: BugColumn[];
  rows: BugRow[];
  onEdit: (rowId: string, colId: string, value: string) => void;
  onCopy: (rows: BugRow[]) => void;
  onDelete: (row: BugRow) => void;
  onOpen: (url: string) => void;
  onConfigure: () => void;
  /** null = AI đang tắt trên máy này → không hiện nút. */
  ai: AiOptions | null;
  /** Vừa gọi AI xong (được hay không) → số lượt đã dùng đổi. */
  onAiUsed: () => void;
}

type Filter = "pending" | "today" | "all";
const FILTER_LABEL: Record<Filter, string> = { pending: "Chưa copy", today: "Hôm nay", all: "Tất cả" };
const EMPTY_TEXT: Record<Filter, string> = {
  pending: "Mọi dòng đều đã copy. Chọn “Hôm nay” hoặc “Tất cả” để xem lại hay copy lần nữa.",
  today: "Hôm nay chưa nhập bug nào.",
  all: "",
};

const S = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none" as const, stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
const IcoCopy = () => <svg {...S}><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>;
const IcoTrash = () => <svg {...S}><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>;
const IcoList = () => <svg {...S}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/></svg>;

function isToday(ms: number): boolean {
  return new Date(ms).toDateString() === new Date().toDateString();
}

export function BugsScreen({ columns, rows, onEdit, onCopy, onDelete, onOpen, onConfigure, ai, onAiUsed }: Props) {
  const [filter, setFilter] = useState<Filter>("pending");
  // Giữ ở đây chứ không theo từng dòng: đổi bộ lọc không làm mất bản AI vừa viết.
  const rewrite = useRewrite({ columns, rows, ai, onAiUsed });

  // Giữ nguyên thứ tự nhập (cũ trước, mới sau) để dán ra sheet đúng trình tự tìm thấy bug.
  const groups: Record<Filter, BugRow[]> = {
    pending: rows.filter((r) => r.copiedAt === null),
    today: rows.filter((r) => isToday(r.createdAt)),
    all: rows,
  };
  const shown = groups[filter];

  return (
    <main className="lib-main">
      <div className="lib-inner">
        <div className="lib-head">
          <h1 className="lib-title">Danh sách bug</h1>
          <div className="lib-head-actions">
            <button className="lib-btn lib-btn--secondary" onClick={onConfigure}>Cấu hình cột</button>
            <button
              className="lib-btn lib-btn--primary"
              disabled={shown.length === 0}
              onClick={() => onCopy(shown)}
              title="Copy các dòng đang hiện, dán một lần vào Excel / Google Sheets"
            >
              <IcoCopy />Copy {shown.length} dòng
            </button>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="lib-empty">
            <IcoList />
            <p>Chưa có bug nào. Lưu một ảnh hoặc video rồi nhập các cột ngay dưới link, dòng đó sẽ nằm ở đây.</p>
          </div>
        ) : (
          <>
            <div className="lib-filters">
              <div className="lib-segment" role="group" aria-label="Lọc dòng">
                {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
                  <button key={f} className={filter === f ? "active" : ""} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                    {FILTER_LABEL[f]} ({groups[f].length})
                  </button>
                ))}
              </div>
              <span className="bug-note" role="status">
                {rewrite.anyBusy
                  ? "AI đang viết lại… bạn vẫn sửa tiếp được"
                  : ai?.nearlyOut && rewrite.available
                    ? "Sắp hết lượt AI hôm nay"
                    : "Bấm vào ô để sửa, tự lưu trên máy này"}
              </span>
            </div>

            {shown.length === 0 ? (
              <div className="lib-empty">
                <IcoList />
                <p>{EMPTY_TEXT[filter]}</p>
              </div>
            ) : (
              <div className="bug-table-wrap">
                <table className="bug-table">
                  <thead>
                    <tr>
                      {columns.map((c, i) => (
                        <th key={c.id} scope="col" className={isMultiline(c) ? "bug-col--long" : undefined}>{columnName(c, i)}</th>
                      ))}
                      <th scope="col" className="bug-col--tools"><span className="sr-only">Thao tác</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => {
                      const { busy, review, error } = rewrite.job(r.id);
                      const canRun = rewrite.canRun(r.values);
                      const runAi = () => rewrite.run(r.id, r.values);
                      return (
                        <Fragment key={r.id}>
                          <tr>
                            {columns.map((c, i) => (
                              <td key={c.id}>
                                {c.kind === "link" ? (
                                  <button className="bug-link" onClick={() => onOpen(r.link)} title="Mở link">{r.link}</button>
                                ) : (
                                  <textarea
                                    className="bug-cell"
                                    rows={1}
                                    spellCheck={false}
                                    aria-label={columnName(c, i)}
                                    value={cellValue(c, r)}
                                    onChange={(e) =>
                                      // Cột một dòng: dán đoạn có xuống dòng vào thì nối lại bằng dấu cách.
                                      onEdit(r.id, c.id, isMultiline(c) ? e.target.value : e.target.value.replace(/\r?\n/g, " "))
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" && !isMultiline(c)) e.preventDefault();
                                    }}
                                  />
                                )}
                              </td>
                            ))}
                            <td className="bug-col--tools">
                              <div className="bug-tools">
                                {r.copiedAt !== null && (
                                  <span className="bug-copied" title={`Copy lúc ${new Date(r.copiedAt).toLocaleString("vi-VN")}`}>✓ Đã copy</span>
                                )}
                                {rewrite.available && (busy ? (
                                  <button className="lib-ico" onClick={() => rewrite.cancel(r.id)} title="AI đang viết lại, bấm để huỷ" aria-label="Huỷ viết lại"><span className="ai-spin" aria-hidden /></button>
                                ) : (
                                  <button
                                    className="lib-ico bug-ai-ico"
                                    disabled={!canRun || review !== null}
                                    onClick={runAi}
                                    title={review ? "Chọn bản muốn dùng ở khung bên dưới" : canRun ? "Viết lại bằng AI. Bạn xem trước rồi mới thay" : `Hãy nhập ${rewrite.needs} trước`}
                                    aria-label="Viết lại bằng AI"
                                  >
                                    AI
                                  </button>
                                ))}
                                <button className="lib-ico" onClick={() => onCopy([r])} title="Copy dòng này" aria-label="Copy dòng này"><IcoCopy /></button>
                                <button className="lib-ico lib-ico--danger" onClick={() => onDelete(r)} title="Xoá dòng này" aria-label="Xoá dòng này"><IcoTrash /></button>
                              </div>
                            </td>
                          </tr>
                          {(review || error) && (
                            <tr className="bug-ai-row">
                              <td colSpan={columns.length + 1}>
                                <div className="bug-ai-panel">
                                  {error && <p className="ai-note ai-note--error" role="alert">⚠ {error}</p>}
                                  {review && (
                                    <AiReview
                                      columns={columns}
                                      values={r.values}
                                      review={review}
                                      onChange={(next) => rewrite.setReview(r.id, next)}
                                      onApply={(cells) => {
                                        for (const [colId, value] of Object.entries(cells)) onEdit(r.id, colId, value);
                                        rewrite.setReview(r.id, null);
                                      }}
                                      onAgain={runAi}
                                      onClose={() => rewrite.setReview(r.id, null)}
                                    />
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
