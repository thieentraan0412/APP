import { useEffect, useState } from "react";

// Ghi bug sau khi lưu ảnh / video, rồi copy dán thẳng vào sheet: mỗi ảnh / video là MỘT DÒNG,
// các ô theo đúng thứ tự cột người dùng cấu hình trong Cài đặt. Mọi thứ nằm trên máy này
// (localStorage), không gửi lên server.

/**
 * text = một dòng · long = nhiều dòng · title = một dòng, lấy sẵn tiêu đề ảnh / video rồi sửa thoải
 * mái · link = app tự điền link chia sẻ, không gõ tay.
 */
export type BugColumnKind = "text" | "long" | "title" | "link";

export interface BugColumn {
  id: string;
  name: string;
  kind: BugColumnKind;
  /** Điền sẵn mỗi khi lưu ảnh / video mới (vd tên tester). Rỗng = ô bắt đầu trống.
   *  Chỉ dùng cho text / long — hai kiểu còn lại app tự lấy giá trị. */
  preset: string;
}

export interface BugRow {
  /** Trùng id của ảnh / video trong thư viện. */
  id: string;
  link: string;
  /** Theo id cột chứ không theo vị trí — đổi thứ tự hay đổi tên cột không làm lệch dữ liệu cũ. */
  values: Record<string, string>;
  createdAt: number;
  /** Lần copy gần nhất; null = chưa copy, hoặc đã sửa lại sau khi copy. */
  copiedAt: number | null;
}

export const DEFAULT_BUG_COLUMNS: BugColumn[] = [
  { id: "menu", name: "Menu", kind: "text", preset: "" },
  { id: "sub", name: "Sub-module", kind: "text", preset: "" },
  { id: "bugs", name: "Bugs", kind: "long", preset: "" },
  { id: "link", name: "Link video/image", kind: "link", preset: "" },
  { id: "tester", name: "Tester", kind: "text", preset: "Thien" },
];

export function columnName(col: BugColumn, index: number): string {
  return col.name.trim() || `Cột ${index + 1}`;
}

export function cellValue(col: BugColumn, row: BugRow): string {
  return col.kind === "link" ? row.link : row.values[col.id] ?? "";
}

// ── Nội dung dán vào Excel / Google Sheets ─────────────────
// Dùng chữ thuần cách nhau bằng Tab chứ không dùng bảng HTML: dán HTML sẽ kéo theo định dạng và
// đè mất viền, chữ đậm có sẵn của sheet.
function tsvCell(value: string): string {
  let s = value.replace(/\r\n?/g, "\n").replace(/\t/g, " ").trim();
  // "- lỗi khi…", "=> sai" bị hiểu là công thức và ra #NAME?. Một dấu cách ở đầu giữ nó là chữ;
  // số thật (-5, +84…) thì để nguyên.
  if (/^[=+\-@]/.test(s) && !/^[+-]?\d[\d.,]*$/.test(s)) s = " " + s;
  // Có xuống dòng thì phải bọc nháy kép, không thì một ô tách thành nhiều dòng. Chữ mở đầu bằng
  // nháy kép cũng phải bọc, không thì Excel nuốt mất cặp nháy đó.
  if (/\n/.test(s) || s.startsWith('"')) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function rowsToTsv(columns: BugColumn[], rows: BugRow[]): string {
  return rows.map((r) => columns.map((c) => tsvCell(cellValue(c, r))).join("\t")).join("\r\n");
}

// ── Lưu trên máy ───────────────────────────────────────────
const COLUMNS_KEY = "bug-columns";
const ROWS_KEY = "bug-rows";

function load<T>(key: string, ok: (v: unknown) => boolean, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    return ok(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

// Cấu hình lưu từ bản chưa có phần điền sẵn thì lấy theo cột mặc định cùng id.
function loadColumns(): BugColumn[] {
  const saved = load<BugColumn[]>(COLUMNS_KEY, (v) => Array.isArray(v) && v.length > 0, DEFAULT_BUG_COLUMNS);
  return saved.map(({ id, name, kind, preset }) => ({
    id, name, kind,
    preset: preset ?? DEFAULT_BUG_COLUMNS.find((d) => d.id === id)?.preset ?? "",
  }));
}

/** Form trống: chỉ có các giá trị điền sẵn. Cột tiêu đề tính là trống ở đây — có tiêu đề nghĩa là
 *  người dùng đã gõ nội dung, nên dòng đó phải được giữ (xem fillTitle). */
function blankValues(columns: BugColumn[]): Record<string, string> {
  return Object.fromEntries(
    columns.filter((c) => c.kind !== "link").map((c) => [c.id, c.kind === "title" ? "" : c.preset])
  );
}

/**
 * Người dùng đã nhập gì chưa? So với form trống chứ không xét ô có chữ hay không: Tester điền sẵn
 * không được tự sinh ra dòng bug, còn xoá tên điền sẵn để gõ tên khác thì phải giữ ô đang trống.
 */
function isTouched(columns: BugColumn[], values: Record<string, string>): boolean {
  return Object.entries(blankValues(columns)).some(([id, blank]) => (values[id] ?? "") !== blank);
}

export function useBugSheet(onStorageError: (message: string) => void) {
  const [columns, setColumns] = useState<BugColumn[]>(loadColumns);
  const [rows, setRows] = useState<BugRow[]>(() => load(ROWS_KEY, Array.isArray, []));

  function persist(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      onStorageError("Không lưu được danh sách bug trên máy: " + String(err));
    }
  }
  useEffect(() => persist(COLUMNS_KEY, columns), [columns]);
  useEffect(() => persist(ROWS_KEY, rows), [rows]);

  /** Giá trị đang hiện trên form của một ảnh / video: dòng đã nhập, chưa có thì form trống. */
  function formValues(id: string): Record<string, string> {
    return rows.find((r) => r.id === id)?.values ?? blankValues(columns);
  }

  /** Gõ trên form ở màn kết quả: tự lưu từng phím. */
  function editForm(id: string, link: string, colId: string, value: string) {
    saveForm(id, link, { ...formValues(id), [colId]: value });
  }

  /**
   * Đưa tiêu đề ảnh / video vào các cột kiểu "Tiêu đề". Gọi lúc vừa lưu xong, và gọi tiếp khi tiêu
   * đề được gõ sau đó (video) — khi ấy chỉ ô còn đúng tiêu đề cũ mới đổi theo, ô người dùng đã tự
   * sửa thì không được ghi đè.
   */
  function fillTitle(id: string, link: string, title: string, previous = "") {
    const values = { ...formValues(id) };
    const follow = columns.filter((c) => c.kind === "title" && (values[c.id] ?? "") === previous.trim());
    if (follow.length === 0 || title.trim() === previous.trim()) return;
    for (const c of follow) values[c.id] = title.trim();
    saveForm(id, link, values);
  }

  /** Dòng chỉ được tạo khi form khác lúc trống, và bị bỏ khi trở lại như lúc trống. */
  function saveForm(id: string, link: string, values: Record<string, string>) {
    setRows((prev) => {
      if (!isTouched(columns, values)) return prev.filter((r) => r.id !== id);
      return prev.some((r) => r.id === id)
        ? prev.map((r) => (r.id === id ? { ...r, link, values, copiedAt: null } : r))
        : [...prev, { id, link, values, createdAt: Date.now(), copiedAt: null }];
    });
  }

  /** Dòng của form, kể cả khi chưa nhập gì thêm — bấm Copy lúc đó vẫn phải ra đủ các cột. */
  function formRow(id: string, link: string): BugRow {
    return rows.find((r) => r.id === id) ?? { id, link, values: formValues(id), createdAt: Date.now(), copiedAt: null };
  }

  /** Sửa ngay trong bảng. Sửa xong coi như chưa copy: bản trong sheet đã cũ. */
  function editRow(id: string, colId: string, value: string) {
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, values: { ...r.values, [colId]: value }, copiedAt: null } : r))
    );
  }

  /** Đánh dấu đã copy; dòng chưa có trong danh sách (copy ngay từ form) thì thêm vào. */
  function markCopied(copied: BugRow[]) {
    const now = Date.now();
    const ids = new Set(copied.map((r) => r.id));
    setRows((prev) => {
      const known = new Set(prev.map((r) => r.id));
      return [
        ...prev.map((r) => (ids.has(r.id) ? { ...r, copiedAt: now } : r)),
        ...copied.filter((r) => !known.has(r.id)).map((r) => ({ ...r, copiedAt: now })),
      ];
    });
  }

  function removeRow(id: string) {
    setRows((prev) => prev.filter((r) => r.id !== id));
  }

  /** Ảnh / video bị xoá → link chết: bỏ các dòng CHƯA copy, dòng đã nằm trong sheet thì giữ. */
  function dropUncopied(ids: string[]) {
    const gone = new Set(ids);
    setRows((prev) => prev.filter((r) => !gone.has(r.id) || r.copiedAt !== null));
  }

  function uncopiedCount(ids: string[]): number {
    const set = new Set(ids);
    return rows.filter((r) => set.has(r.id) && r.copiedAt === null).length;
  }

  return {
    columns, setColumns, rows,
    formValues, editForm, fillTitle, formRow, editRow, markCopied, removeRow, dropUncopied, uncopiedCount,
  };
}
