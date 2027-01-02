import { useEffect, useRef, useState } from "react";
import { rewriteBug } from "./api";
import { columnName, fillFields, isMultiline, resolveFills, usesAi, type BugColumn, type BugRow, type FillResult } from "./bugsheet";
import type { PROVIDER_NAME } from "./ai";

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

export interface AiOptions {
  gemini: boolean;
  fill: boolean;
  nearlyOut: boolean;
}

interface Job {
  busy: boolean;
  review: Review | null;
  error: string | null;
}
const IDLE: Job = { busy: false, review: null, error: null };

interface Options {
  columns: BugColumn[];
  /** Mọi dòng bug đang lưu — nguồn giá trị để AI tự điền ô trống. */
  rows: BugRow[];
  /** null = AI đang tắt trên máy này. */
  ai: AiOptions | null;
  /** Vừa gọi AI xong (được hay không) → số lượt đã dùng đổi. */
  onAiUsed: () => void;
}

/**
 * AI viết lại các cột có bật "Viết lại": chờ → xem hai bản → chọn. Ở đây chỉ giữ bản nháp, không ô
 * nào bị đổi cho tới khi người dùng bấm "Dùng bản mới". Mỗi dòng bug (theo `id`) chạy riêng.
 */
export function useRewrite({ columns, rows, ai, onAiUsed }: Options) {
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const calls = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const running = calls.current;
    return () => running.forEach((c) => c.abort()); // rời màn hình thì thôi chờ
  }, []);

  const aiColumns = columns.filter(usesAi);
  const filledIn = (values: Record<string, string>) => aiColumns.filter((c) => (values[c.id] ?? "").trim() !== "");
  const patch = (id: string, change: Partial<Job>) =>
    setJobs((prev) => ({ ...prev, [id]: { ...(prev[id] ?? IDLE), ...change } }));

  async function run(id: string, values: Record<string, string>) {
    const filled = filledIn(values);
    if (calls.current.has(id) || !ai || filled.length === 0) return;
    const sent = Object.fromEntries(filled.map((c) => [c.id, values[c.id].trim()]));
    const blanks = ai.fill ? fillFields(columns, rows, values) : [];
    const asked = blanks.filter((f) => f.values.length > 0);
    const ctrl = new AbortController();
    calls.current.set(id, ctrl);
    patch(id, { busy: true, review: null, error: null });
    try {
      const r = await rewriteBug(
        filled.map((c) => ({ id: c.id, text: sent[c.id], multiline: isMultiline(c), layout: c.aiLayout.trim() })),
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
      patch(id, {
        review: {
          provider: r.provider,
          sent: { ...sent, ...Object.fromEntries(ids.map((c) => [c, ""])) },
          draft: { ...r.results, ...Object.fromEntries(ids.map((c) => [c, fills[c].value])) },
          picked: Object.fromEntries([...Object.keys(sent), ...ids].map((c) => [c, true])),
          fills,
        },
      });
    } catch (err) {
      if (!ctrl.signal.aborted) patch(id, { error: err instanceof Error ? err.message : String(err) });
    } finally {
      if (calls.current.get(id) === ctrl) {
        calls.current.delete(id);
        patch(id, { busy: false });
      }
      if (!ctrl.signal.aborted) onAiUsed();
    }
  }

  function cancel(id: string) {
    calls.current.get(id)?.abort();
    calls.current.delete(id);
    patch(id, { busy: false });
  }

  return {
    /** Có gì để hiện nút không: AI đang bật và có ít nhất một cột được viết lại. */
    available: ai !== null && aiColumns.length > 0,
    anyBusy: Object.values(jobs).some((j) => j.busy),
    job: (id: string): Job => jobs[id] ?? IDLE,
    canRun: (values: Record<string, string>) => filledIn(values).length > 0,
    /** "“Bugs” hoặc “Ghi chú”" — để nhắc phải nhập cột nào trước. */
    needs: aiColumns.map((c) => `“${columnName(c, columns.indexOf(c))}”`).join(" hoặc "),
    run,
    cancel,
    setReview: (id: string, review: Review | null) => patch(id, { review }),
  };
}
