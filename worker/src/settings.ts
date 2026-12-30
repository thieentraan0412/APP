// Cài đặt dùng chung cho mọi máy (bảng app_settings) + mức trần dung lượng R2.
// Worker là nơi CHẶN; app chỉ báo trước cho người dùng. Vì vậy mọi số app gửi lên đều được
// kiểm tra lại ở đây.
import type { Env } from "./index";

export interface LimitValues {
  /** Neuron Cloudflare Workers AI mỗi ngày, cả nhóm */
  cfNeurons: number;
  /** Token Cloudflare (gửi + nhận) mỗi ngày, cả nhóm */
  cfTokens: number;
  /** Dung lượng tối đa trên R2, byte */
  r2Bytes: number;
}

// Mức cao nhất cố ý nằm dưới phần miễn phí của Cloudflare (10.000 neuron/ngày, 10 GB) nên gõ
// nhầm trong app cũng không thể vượt ra phần tính tiền.
export const LIMIT_RANGES: Record<keyof LimitValues, { min: number; max: number; default: number }> = {
  cfNeurons: { min: 0, max: 9_500, default: 8_000 },
  cfTokens: { min: 0, max: 550_000, default: 400_000 },
  r2Bytes: { min: 1_000_000_000, max: 9_500_000_000, default: 9_000_000_000 },
};
const LIMIT_KEYS = Object.keys(LIMIT_RANGES) as (keyof LimitValues)[];

let tablePromise: Promise<void> | null = null;
function ensureTable(env: Env): Promise<void> {
  if (!tablePromise) {
    tablePromise = env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS app_settings (
         key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)`
    )
      .run()
      .then(() => undefined)
      .catch((err) => {
        tablePromise = null; // cho phép thử lại ở request sau
        throw err;
      });
  }
  return tablePromise;
}

export async function readSettings(env: Env): Promise<Map<string, string>> {
  await ensureTable(env);
  const { results } = await env.DB.prepare("SELECT key, value FROM app_settings").all<{ key: string; value: string }>();
  return new Map((results || []).map((r) => [r.key, r.value]));
}

export async function writeSettings(env: Env, entries: Record<string, string | number>): Promise<void> {
  await ensureTable(env);
  const now = Date.now();
  await env.DB.batch(
    Object.entries(entries).map(([key, value]) =>
      env.DB.prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).bind(key, String(value), now)
    )
  );
}

export function limitsFrom(settings: Map<string, string>): LimitValues {
  const pick = (key: keyof LimitValues) => {
    const { min, max, default: def } = LIMIT_RANGES[key];
    const raw = settings.get(key);
    const n = raw === undefined ? NaN : Number(raw);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };
  return { cfNeurons: pick("cfNeurons"), cfTokens: pick("cfTokens"), r2Bytes: pick("r2Bytes") };
}

/** Lọc số app gửi lên. Trả về phần hợp lệ, hoặc tên ô sai đầu tiên. */
export function parseLimits(body: unknown): { values: Partial<LimitValues> } | { invalid: string } {
  const values: Partial<LimitValues> = {};
  const src = (body ?? {}) as Record<string, unknown>;
  for (const key of LIMIT_KEYS) {
    if (!(key in src)) continue;
    const n = src[key];
    const { min, max } = LIMIT_RANGES[key];
    if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) return { invalid: key };
    values[key] = n;
  }
  return { values };
}

/** Chủ hệ thống = email nằm trong secret OWNER_EMAILS (cách nhau bằng dấu phẩy). */
export function isOwner(env: Env, email: string): boolean {
  return (env.OWNER_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.trim().toLowerCase());
}

// ---------- Dung lượng R2 ----------
// Đã dùng = tổng cột items.bytes (có sẵn trong D1) + phần D1 không biết tới (file rác), đo mỗi
// ngày một lần khi đối chiếu với R2. Nhờ vậy tải lên không phải quét lại bucket.
export const R2_EXTRA_KEY = "r2_extra_bytes";
export const R2_CHECKED_KEY = "r2_checked_at";

export interface StorageQuota {
  limit: number;
  extra: number;
}

export function quotaFrom(settings: Map<string, string>): StorageQuota {
  return { limit: limitsFrom(settings).r2Bytes, extra: Number(settings.get(R2_EXTRA_KEY)) || 0 };
}

export async function storageUsed(env: Env, quota: StorageQuota): Promise<number> {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(bytes), 0) AS n FROM items").first<{ n: number }>();
  return (row?.n ?? 0) + quota.extra;
}

/** Nội dung trả về khi hết chỗ. `error` là câu hiện được ngay cho người dùng. */
export async function storageFullBody(env: Env, quota: StorageQuota, need: number) {
  const used = await storageUsed(env, quota);
  const gb = (n: number) => (n / 1e9).toFixed(2).replace(".", ",");
  const mb = (n: number) => (n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(".", ",");
  return {
    error: `Kho đã dùng ${gb(used)} / ${gb(quota.limit)} GB, không đủ chỗ cho ${mb(need)} MB`,
    code: "storage_full",
    used,
    limit: quota.limit,
    need,
  };
}
