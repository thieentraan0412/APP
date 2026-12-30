import { nanoid } from "nanoid";
import { columnName, type BugColumn, type BugColumnKind } from "../lib/bugsheet";

interface Props {
  columns: BugColumn[];
  onChange: (next: BugColumn[]) => void;
  /** Hai việc có thể làm khuất dữ liệu đã nhập → App hỏi lại trước khi làm. */
  onRemove: (col: BugColumn) => void;
  onReset: () => void;
}

const KIND_LABEL: Record<BugColumnKind, string> = { text: "Một dòng", long: "Nhiều dòng", title: "Tiêu đề", link: "Link tự điền" };
// Hai kiểu app tự lấy giá trị: ô "Điền sẵn" bị khoá và nói rõ lấy từ đâu.
const AUTO_SOURCE: Partial<Record<BugColumnKind, string>> = { title: "Tiêu đề đã gõ", link: "Link vừa lưu" };

const S = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none" as const, stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
const TableIcon = (
  <svg {...S} width={20} height={20}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 4v16M15 4v16" /></svg>
);

export function BugColumnsCard({ columns, onChange, onRemove, onReset }: Props) {
  function patch(id: string, change: Partial<BugColumn>) {
    onChange(columns.map((c) => (c.id === id ? { ...c, ...change } : c)));
  }

  function move(index: number, delta: -1 | 1) {
    const next = [...columns];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  }

  return (
    <section className="settings-card">
      <div className="settings-card-head">
        <div className="settings-card-icon">{TableIcon}</div>
        <div className="settings-card-heading">
          <h3 className="settings-card-title">Cột bug để dán vào Excel</h3>
          <p className="settings-card-desc">
            Lưu ảnh / video xong, app hiện form với đúng các cột này. Xếp thứ tự giống sheet của bạn thì
            copy một lần là dán khớp từng ô. Mỗi lần lưu mới, form trống lại từ đầu, trừ link và các cột có “Điền sẵn”. Kiểu “Tiêu đề” lấy tiêu
            đề bạn gõ cho ảnh / video, vào form vẫn sửa được.
          </p>
        </div>
      </div>
      <div className="settings-card-body">
        <div className="bugcol-row bugcol-head" aria-hidden>
          <span />
          <span>Tên cột</span>
          <span>Kiểu nhập</span>
          <span>Điền sẵn</span>
        </div>
        <ol className="bugcol-list">
          {columns.map((c, i) => {
            const name = columnName(c, i);
            return (
              <li key={c.id} className="bugcol-row">
                <span className="bugcol-index">{i + 1}</span>
                <input
                  className="bug-input"
                  type="text"
                  spellCheck={false}
                  aria-label={`Tên cột ${i + 1}`}
                  placeholder={`Cột ${i + 1}`}
                  value={c.name}
                  onChange={(e) => patch(c.id, { name: e.target.value })}
                />
                <select
                  className="lib-select"
                  aria-label={`Kiểu nhập của cột ${name}`}
                  value={c.kind}
                  onChange={(e) => patch(c.id, { kind: e.target.value as BugColumnKind })}
                >
                  {(Object.keys(KIND_LABEL) as BugColumnKind[]).map((k) => (
                    <option key={k} value={k}>{KIND_LABEL[k]}</option>
                  ))}
                </select>
                <input
                  className="bug-input"
                  type="text"
                  spellCheck={false}
                  aria-label={`Giá trị điền sẵn của cột ${name}`}
                  disabled={c.kind in AUTO_SOURCE}
                  placeholder={AUTO_SOURCE[c.kind] ?? "Để trống"}
                  value={c.kind in AUTO_SOURCE ? "" : c.preset}
                  onChange={(e) => patch(c.id, { preset: e.target.value })}
                />
                <button className="lib-ico" disabled={i === 0} onClick={() => move(i, -1)} title="Đưa lên" aria-label={`Đưa cột ${name} lên`}>
                  <svg {...S}><path d="M12 19V5M6 11l6-6 6 6" /></svg>
                </button>
                <button className="lib-ico" disabled={i === columns.length - 1} onClick={() => move(i, 1)} title="Đưa xuống" aria-label={`Đưa cột ${name} xuống`}>
                  <svg {...S}><path d="M12 5v14M6 13l6 6 6-6" /></svg>
                </button>
                <button
                  className="lib-ico lib-ico--danger"
                  disabled={columns.length === 1}
                  onClick={() => onRemove(c)}
                  title={columns.length === 1 ? "Phải còn ít nhất một cột" : "Xoá cột"}
                  aria-label={`Xoá cột ${name}`}
                >
                  <svg {...S}><path d="M18 6 6 18M6 6l12 12" /></svg>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      <div className="settings-card-footer">
        <button onClick={() => onChange([...columns, { id: nanoid(8), name: "", kind: "text", preset: "" }])}>+ Thêm cột</button>
        <button onClick={onReset}>Khôi phục mặc định</button>
        <span className="settings-hint">{columns.length} cột · đổi xong là lưu ngay</span>
      </div>
    </section>
  );
}
