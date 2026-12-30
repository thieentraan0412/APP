import { useEffect, useRef } from "react";
import { columnName, type BugColumn } from "../lib/bugsheet";

interface Props {
  columns: BugColumn[];
  values: Record<string, string>;
  link: string;
  /** Nội dung đang hiện đã nằm trong clipboard / sheet rồi (chưa sửa gì thêm từ lúc copy). */
  copied: boolean;
  onEdit: (colId: string, value: string) => void;
  onCopy: () => void;
}

// Form nhập bug hiện ngay dưới thanh link sau khi lưu ảnh / video. Các ô xếp theo đúng thứ tự cột
// trong sheet. Không có nút Lưu: gõ tới đâu lưu tới đó, rời màn hình lúc nào cũng không mất.
// Bên gọi đặt `key={id}` để mỗi ảnh / video mới là một form mới (con trỏ nhảy lại vào ô trống đầu).
export function BugForm({ columns, values, link, copied, onEdit, onCopy }: Props) {
  const boxRef = useRef<HTMLElement>(null);

  // Vào thẳng ô trống đầu tiên, bỏ qua các cột đã điền sẵn.
  useEffect(() => {
    const fields = boxRef.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-bug-field]");
    if (fields?.length) (Array.from(fields).find((f) => !f.value) ?? fields[0]).focus({ preventScroll: true });
  }, []);

  return (
    <section
      ref={boxRef}
      className="bug-form"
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
      <div className="bug-fields">
        {columns.map((c, i) => {
          const id = `bug-field-${c.id}`;
          return (
            <div key={c.id} className={"bug-field" + (c.kind === "long" ? " bug-field--long" : "")}>
              <label htmlFor={id}>{columnName(c, i)}</label>
              {c.kind === "link" ? (
                <input id={id} className="bug-input" readOnly value={link} title="App tự điền link vừa lưu" />
              ) : c.kind === "long" ? (
                <textarea
                  id={id}
                  data-bug-field
                  spellCheck={false}
                  className="bug-input"
                  rows={2}
                  value={values[c.id] ?? ""}
                  onChange={(e) => onEdit(c.id, e.target.value)}
                />
              ) : (
                <input
                  id={id}
                  data-bug-field
                  spellCheck={false}
                  className="bug-input"
                  type="text"
                  autoComplete="off"
                  value={values[c.id] ?? ""}
                  onChange={(e) => onEdit(c.id, e.target.value)}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="bug-form-foot">
        <span className="hint">Tự lưu vào Danh sách bug khi bạn nhập</span>
        <button className="primary" onClick={onCopy} title={`Copy rồi dán vào ô ở cột “${columnName(columns[0], 0)}” trong Excel / Google Sheets (Ctrl+Enter)`}>
          {copied ? "Đã copy dòng ✓" : "Copy dòng cho Excel"}
        </button>
      </div>
    </section>
  );
}
