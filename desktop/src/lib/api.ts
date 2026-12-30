// Gọi API Worker để upload, lấy link, và quản lý nội dung.
import type { Annotations } from "../types";
import { getToken } from "./auth";
import { whenText } from "./ai";

// Đọc cấu hình từ .env (xem desktop/.env.example). Vite chỉ expose biến VITE_*.
// Lưu ý: API key vẫn nằm trong bản build app desktop nên không thật sự bí mật —
// chỉ chặn lạm dụng thông thường.
const WORKER_URL = import.meta.env.VITE_WORKER_URL;
const API_KEY = import.meta.env.VITE_API_KEY;

if (!WORKER_URL || !API_KEY) {
  console.error(
    "Thiếu cấu hình: hãy tạo desktop/.env với VITE_WORKER_URL và VITE_API_KEY (xem .env.example)."
  );
}

export interface UploadResult {
  id: string;
  url: string;
  /** Khôi phục: true = xin lại được id cũ nên link chia sẻ cũ sống lại. Worker đời cũ
   *  không trả trường này → coi như không giữ được, chỉ ảnh hưởng câu thông báo. */
  keptId?: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Gọi fetch có tự thử lại khi lỗi mạng/treo. WebView2 lúc mới mở app hay để request đầu
// tiên treo (network stack chưa sẵn sàng, hoặc qua VPN/proxy) → huỷ sau timeoutMs rồi thử
// lại; lần sau (mạng đã sẵn sàng) thường chạy được. Request khoẻ chỉ ~0.2s nên GET treo
// >10s coi như kẹt, huỷ sớm để thử lại nhanh thay vì để người dùng chờ.
async function fetchRetry(
  url: string,
  opts?: RequestInit,
  attempts = 4,
  delayMs = 800
): Promise<Response> {
  // Upload (có body: FormData ảnh/video) có thể lâu → 120s; GET nhẹ → 10s.
  const timeoutMs = opts?.body ? 120000 : 10000;
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await globalThis.fetch(url, { ...opts, signal: ctrl.signal });
    } catch (e) {
      lastErr = e;
      if (i < attempts - 1) await sleep(delayMs * (i + 1)); // backoff tăng dần
    } finally {
      clearTimeout(timer);
    }
  }
  // Hết lượt: đổi lỗi kỹ thuật (AbortError/Failed to fetch) thành thông báo rõ, hành động được.
  const e = lastErr as { name?: string };
  if (e?.name === "AbortError" || lastErr instanceof TypeError) {
    throw new Error('Không kết nối được máy chủ (mạng chậm hoặc VPN?). Hãy bấm "Làm mới".');
  }
  throw lastErr;
}

/** Lỗi Worker trả về kèm mã, để giao diện biết nên đưa ra lối thoát nào. */
export class ApiError extends Error {
  constructor(message: string, readonly code: string | null = null) {
    super(message);
  }
}
export const isStorageFull = (err: unknown): boolean => err instanceof ApiError && err.code === "storage_full";

/** Câu lỗi để hiện: lỗi của Worker đã là tiếng Việt trọn câu, không cần chữ "Error:" ở đầu. */
export const errorText = (err: unknown): string => (err instanceof ApiError ? err.message : String(err));

async function apiError(res: Response, fallback: string): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
  return body?.code && body.error ? new ApiError(body.error, body.code) : new ApiError(`${fallback} (HTTP ${res.status})`);
}

/** Gọi MỘT lần, có hạn chờ, huỷ được. Dùng cho việc không nên tự thử lại (AI tốn lượt). */
async function fetchOnce(path: string, timeoutMs: number, opts: RequestInit = {}, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  signal?.addEventListener("abort", abort);
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, timeoutMs);
  try {
    const res = await globalThis.fetch(`${WORKER_URL}${path}`, { ...opts, headers: { ...authHeaders(), ...opts.headers }, signal: ctrl.signal });
    // Đọc hết nội dung trong hạn chờ: có phản hồi rồi vẫn có thể treo ở phần thân.
    return new Response(await res.arrayBuffer(), { status: res.status });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

// ---------- Mức trần dùng chung ----------
export interface LimitValues {
  cfNeurons: number;
  cfTokens: number;
  r2Bytes: number;
}
export interface ServerSettings {
  values: LimitValues;
  ranges: Record<keyof LimitValues, { min: number; max: number; default: number }>;
  r2Used: number;
  /** Chỉ chủ hệ thống sửa được. */
  canEdit: boolean;
}

export async function getServerSettings(): Promise<ServerSettings> {
  const res = await fetchOnce("/api/settings", 10_000);
  if (!res.ok) throw await apiError(res, "Không tải được giới hạn");
  return res.json();
}

export async function patchServerSettings(values: Partial<LimitValues>): Promise<ServerSettings> {
  const res = await fetchOnce("/api/settings", 10_000, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(values),
  }).catch(() => { throw new ApiError("Không kết nối được máy chủ, chưa lưu. Hãy thử lại"); });
  if (!res.ok) throw await apiError(res, "Chưa lưu được");
  return res.json();
}

/**
 * Kiểm tra chỗ trống trước khi đẩy file nặng lên, khỏi mất vài phút tải rồi mới bị từ chối.
 * Không hỏi được (mất mạng, máy chủ đời cũ) thì cứ tải: máy chủ mới là nơi quyết định.
 */
async function assertStorageRoom(bytes: number) {
  if (bytes < 5_000_000) return;
  let s: ServerSettings;
  try {
    const res = await fetchOnce("/api/settings", 4_000);
    if (!res.ok) return;
    s = await res.json();
  } catch {
    return;
  }
  if (s.r2Used + bytes <= s.values.r2Bytes) return;
  const gb = (n: number) => (n / 1e9).toFixed(2).replace(".", ",");
  throw new ApiError(`Kho đã dùng ${gb(s.r2Used)} / ${gb(s.values.r2Bytes)} GB, không đủ chỗ cho ${Math.round(bytes / 1e6)} MB`, "storage_full");
}

// ---------- AI viết lại nội dung bug ----------
export interface AiProviderToday {
  ok: number;
  errors: number;
  calls: number;
  input: number;
  output: number;
  neurons: number;
  /** Số lượt phải ước tính token vì dịch vụ không trả về */
  estimated: number;
  resetAt: number;
}
export interface AiUsage {
  cloudflare: AiProviderToday & { maxNeurons: number; maxTokens: number };
  gemini: AiProviderToday & { configured: boolean; blockedUntil: number | null };
  mine: { calls: number; tokens: number };
  days: { day: string; provider: "cloudflare" | "gemini"; tokens: number; ok: number; errors: number }[];
}

export async function getAiUsage(): Promise<AiUsage> {
  const res = await fetchOnce("/api/ai/usage", 10_000);
  if (!res.ok) throw await apiError(res, "Không tải được thống kê AI");
  return res.json();
}

/** Chỉ gửi chữ của các cột được bật AI. Lỗi ném ra đã là câu hiện được ngay. */
export async function rewriteBug(
  fields: { id: string; text: string; multiline: boolean; layout: string }[],
  /** Giá trị cũ của từng cột trống để AI chọn, xem fillOptions trong bugsheet.ts. */
  choices: { name: string; options: string[] }[],
  allowGemini: boolean,
  signal: AbortSignal
): Promise<{ provider: "cloudflare" | "gemini"; results: Record<string, string>; picks?: (number | null)[] }> {
  let res: Response;
  try {
    // 30 giây: Worker chờ mỗi dịch vụ tối đa 12 giây và có thể thử cả hai.
    res = await fetchOnce("/api/ai/rewrite", 30_000, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields, allowGemini, ...(choices.length > 0 && { choices }) }),
    }, signal);
  } catch {
    throw new ApiError("AI không trả lời, có thể do mạng chậm. Nội dung của bạn vẫn còn, hãy thử lại");
  }
  if (res.ok) return res.json();
  const body = (await res.json().catch(() => null)) as { error?: string; code?: string; resetAt?: number } | null;
  if (res.status === 401) throw new ApiError("Phiên đăng nhập đã hết hạn. Hãy đăng xuất rồi đăng nhập lại để dùng AI");
  if (res.status === 404) throw new ApiError("Máy chủ chưa có chức năng AI, cần cập nhật máy chủ");
  if (body?.code && body.error) {
    throw new ApiError(body.resetAt ? `${body.error}. Dùng lại được từ ${whenText(body.resetAt)}` : body.error, body.code);
  }
  throw new ApiError("AI chưa viết lại được, hãy thử lại");
}

export interface LibraryItem {
  id: string;
  type: "image" | "video";
  title: string | null;
  createdAt: number;
  url: string;
  fileUrl: string;
  hasAnnotations: boolean;
}

export interface ItemDetail {
  id: string;
  type: "image" | "video";
  title: string | null;
  createdAt: number;
  annotations: Annotations | null;
  hasOriginal: boolean;
  originalUrl: string | null;
  url: string;
}

// ---------- Tạo mới ----------

// Cloudflare (gói Free/Pro) từ chối mọi request lớn hơn 100 MB ngay ở rìa mạng (HTTP 413), và
// fetchRetry còn thử lại tới 4 lần — tức đẩy hàng trăm MB vô ích rồi mới báo một lỗi khó hiểu.
// Chặn từ trước với lời giải thích; chừa ~5 MB cho phần đầu multipart.
export const UPLOAD_MAX_BYTES = 95 * 1000 * 1000;

function assertUploadSize(bytes: number, what: string, hint: string) {
  if (bytes <= UPLOAD_MAX_BYTES) return;
  const mb = (n: number) => Math.round(n / 1_000_000);
  throw new Error(`${what} nặng ${Math.ceil(bytes / 1_000_000)} MB, vượt giới hạn ${mb(UPLOAD_MAX_BYTES)} MB mỗi lần tải lên (Cloudflare chỉ nhận tối đa 100 MB). ${hint}`);
}

export async function uploadImage(
  flattened: Blob,
  original: Blob,
  annotations: Annotations,
  title = ""
): Promise<UploadResult> {
  assertUploadSize(flattened.size + original.size, "Ảnh", "Hãy dùng ảnh có độ phân giải nhỏ hơn.");
  const form = new FormData();
  form.append("file", flattened, "image.webp");
  form.append("original", original, "original.webp");
  form.append("type", "image");
  form.append("annotations", JSON.stringify(annotations));
  form.append("title", title);
  return postUpload(form);
}

export async function uploadVideo(blob: Blob): Promise<UploadResult> {
  assertUploadSize(blob.size, "Video", "Cắt bớt đoạn rồi lưu lại, hoặc dùng \"Lưu vào máy\".");
  await assertStorageRoom(blob.size);
  const form = new FormData();
  form.append("file", blob, "video.mp4");
  form.append("type", "video");
  return postUpload(form);
}

/**
 * Tải một mục từ kho lưu trữ dưới máy trở lại cloud (khôi phục).
 * Xin lại đúng id cũ để link chia sẻ cũ sống lại. Id nào đã có chủ (thường do khôi phục
 * cùng thư mục kho lần thứ hai) thì worker tự cấp id mới và báo qua `keptId` — không bao
 * giờ giẫm lên mục đang có.
 */
export async function restoreUpload(params: {
  /** Id cũ ghi trong manifest; worker chỉ dùng lại nếu id đó còn trống. */
  id: string;
  file: Blob;
  original: Blob | null;
  type: "image" | "video";
  title: string;
  annotations: Annotations | null;
  createdAt: number;
}): Promise<UploadResult> {
  const form = new FormData();
  const ext = params.type === "video" ? "mp4" : "webp";
  form.append("file", params.file, `restore.${ext}`);
  form.append("id", params.id);
  if (params.type === "image" && params.original) {
    form.append("original", params.original, "original.webp");
  }
  form.append("type", params.type);
  if (params.annotations) form.append("annotations", JSON.stringify(params.annotations));
  form.append("title", params.title);
  // Giữ nguyên thời điểm tạo cũ để mục khôi phục nằm đúng mốc thời gian của nó trong thư
  // viện. Worker chưa cập nhật sẽ bỏ qua trường này → mục mang ngày khôi phục, không lỗi.
  form.append("createdAt", String(params.createdAt));
  return postUpload(form);
}

async function postUpload(form: FormData): Promise<UploadResult> {
  const res = await fetchRetry(`${WORKER_URL}/api/upload`, {
    method: "POST",
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) throw await apiError(res, "Tải lên thất bại");
  return res.json();
}

// ---------- Quản lý ----------
// Gửi kèm cả token phiên đăng nhập (Bearer) và API key (tương thích ngược).
function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  if (API_KEY) headers["x-api-key"] = API_KEY;
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

// Gộp các lời gọi listItems() đồng thời vào CHUNG một request đang bay.
// Lúc khởi động (nhất là dev + React.StrictMode) hàm này bị gọi nhiều lần cùng lúc
// (openLibrary + loadUsageStats × 2). Nếu để chạy song song, một request có thể rớt
// và hiện "Failed to fetch" dù các request khác thành công. Coalescing → 1 fetch thật,
// mọi caller nhận cùng kết quả.
let itemsInFlight: Promise<LibraryItem[]> | null = null;

export function listItems(): Promise<LibraryItem[]> {
  if (itemsInFlight) return itemsInFlight;
  const p = (async () => {
    const res = await fetchRetry(`${WORKER_URL}/api/items`, { headers: authHeaders() });
    if (!res.ok) throw new Error(`Không tải được danh sách (HTTP ${res.status})`);
    const data = await res.json();
    return data.items as LibraryItem[];
  })();
  itemsInFlight = p;
  // Xong (thành công hay lỗi) thì xoá cache in-flight để lần sau tải dữ liệu mới.
  p.finally(() => { if (itemsInFlight === p) itemsInFlight = null; });
  return p;
}

export async function getItem(id: string): Promise<ItemDetail> {
  const res = await fetchRetry(`${WORKER_URL}/api/items/${id}`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Không tải được chi tiết (HTTP ${res.status})`);
  return res.json();
}

export async function deleteItem(id: string): Promise<void> {
  const res = await fetchRetry(`${WORKER_URL}/api/items/${id}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`Xoá thất bại (HTTP ${res.status})`);
}

export async function updateItem(
  id: string,
  flattened: Blob,
  annotations: Annotations,
  title = ""
): Promise<{ url: string }> {
  const form = new FormData();
  form.append("file", flattened, "image.webp");
  form.append("annotations", JSON.stringify(annotations));
  form.append("title", title);
  return patchItem(id, form);
}

// Thay file video của một mục đã đăng (sau khi cắt lại) — giữ nguyên id nên link cũ vẫn chạy.
// Worker ghi đè đúng key R2 cũ với mime video/mp4 và cập nhật lại dung lượng.
export async function updateVideo(id: string, blob: Blob, title = ""): Promise<{ url: string }> {
  assertUploadSize(blob.size, "Video", "Cắt bớt đoạn rồi lưu lại.");
  const form = new FormData();
  form.append("file", blob, "video.mp4");
  form.append("title", title);
  return patchItem(id, form);
}

// Chỉ cập nhật tiêu đề (dùng cho video — không có editor)
export async function updateTitle(id: string, title: string): Promise<{ url: string }> {
  const form = new FormData();
  form.append("title", title);
  return patchItem(id, form);
}

async function patchItem(id: string, form: FormData): Promise<{ url: string }> {
  const res = await fetchRetry(`${WORKER_URL}/api/items/${id}`, {
    method: "PATCH",
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) throw await apiError(res, "Cập nhật thất bại");
  return res.json();
}

export interface UsageStats {
  generatedAt: number;
  r2: {
    bytes: number;
    objectCount: number;
    imageBytes: number;
    videoBytes: number;
    originalBytes: number;
    otherBytes: number;
    listOperations: number;
  };
  d1: {
    bytes: number;
    rowsReadByThisRefresh: number;
    totalItems: number;
    imageCount: number;
    videoCount: number;
    userCount: number;
    sessionCount: number;
    oldestItemAt: number | null;
    newestItemAt: number | null;
  };
  growth: {
    last7Days: UsageGrowthPeriod;
    last30Days: UsageGrowthPeriod;
  };
}

export interface UsageGrowthPeriod {
  items: number;
  images: number;
  videos: number;
}

let usageInFlight: Promise<UsageStats> | null = null;

/** Lấy số liệu thật trên toàn bucket R2 và toàn database D1 (không bị LIMIT 200). */
export function getUsageStats(): Promise<UsageStats> {
  if (usageInFlight) return usageInFlight;
  const p = (async () => {
    const res = await fetchRetry(`${WORKER_URL}/api/usage`, { headers: authHeaders() });
    if (!res.ok) throw new Error(`Không tải được thống kê (HTTP ${res.status})`);
    return res.json() as Promise<UsageStats>;
  })();
  usageInFlight = p;
  p.finally(() => { if (usageInFlight === p) usageInFlight = null; });
  return p;
}

// ---------- Quản lý dữ liệu theo thời gian ----------
export interface StorageDay {
  day: string; // yyyy-mm-dd theo giờ địa phương
  items: number;
  bytes: number;
  images: number;
  videos: number;
  imageBytes: number;
  videoBytes: number;
  unsized: number; // số mục chưa biết dung lượng (cần Đồng bộ)
}

export interface StorageOverview {
  generatedAt: number;
  total: {
    items: number;
    bytes: number;
    images: number;
    videos: number;
    imageBytes: number;
    videoBytes: number;
    unsized: number;
  };
  oldestAt: number | null;
  newestAt: number | null;
  days: StorageDay[];
}

export interface StorageItem {
  id: string;
  type: "image" | "video";
  title: string | null;
  createdAt: number;
  bytes: number | null;
  url: string;
  fileUrl: string;
}

// ---------- Mức đã tiêu theo ngày (worker tự đếm) ----------
export interface DailyUsage {
  day: string; // yyyy-mm-dd theo UTC
  requests: number;
  classA: number;
  classB: number;
  rowsWritten: number;
  updatedAt: number;
}

export interface DailyUsageReport {
  /** Ngày UTC hiện tại — dùng để biết dòng nào là "hôm nay" theo mốc Cloudflare. */
  today: string;
  timezone: string;
  days: DailyUsage[];
}

export async function getDailyUsage(days = 30): Promise<DailyUsageReport> {
  const res = await fetchRetry(`${WORKER_URL}/api/usage/daily?days=${days}`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Không tải được mức đã dùng (HTTP ${res.status})`);
  return res.json();
}

// ---------- Sổ kho lưu trữ dưới máy (dùng chung mọi máy) ----------
export interface ArchiveStore {
  id: string;
  /** Tên máy đang giữ thư mục kho này */
  device: string;
  dir: string;
  items: number;
  bytes: number;
  updatedAt: number;
}

export interface ArchivedItem {
  itemId: string;
  storeId: string;
  device: string;
  dir: string;
  type: "image" | "video";
  title: string | null;
  bytes: number | null;
  createdAt: number | null;
  archivedAt: number | null;
  file: string | null;
}

/** Mọi kho của mọi máy. Máy nào đăng nhập cùng tài khoản cũng thấy như nhau. */
export async function getArchiveStores(): Promise<ArchiveStore[]> {
  const res = await fetchRetry(`${WORKER_URL}/api/archives`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Không tải được sổ kho (HTTP ${res.status})`);
  const data = await res.json();
  return Array.isArray(data?.stores) ? data.stores : [];
}

/** Các mục trong một kho (`store`), hoặc tra một mục đang nằm ở những kho nào (`item`). */
export async function getArchivedItems(q: { store?: string; item?: string }): Promise<ArchivedItem[]> {
  const qs = q.store ? `store=${encodeURIComponent(q.store)}` : `item=${encodeURIComponent(q.item ?? "")}`;
  const res = await fetchRetry(`${WORKER_URL}/api/archives/items?${qs}`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Không tra được kho (HTTP ${res.status})`);
  const data = await res.json();
  return Array.isArray(data?.items) ? data.items : [];
}

/** Ghi nhận kho lên cloud sau khi lưu về máy. Gửi cả manifest để tra ngược từng mục. */
export async function putArchiveStore(params: {
  device: string;
  dir: string;
  items: Array<{
    id: string; type: "image" | "video"; title: string;
    bytes: number; createdAt: number; archivedAt: number; file: string;
  }>;
}): Promise<{ id: string }> {
  const res = await fetchRetry(`${WORKER_URL}/api/archives`, {
    method: "POST",
    headers: { ...authHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(`Không ghi được sổ kho (HTTP ${res.status})`);
  return res.json();
}

/**
 * Nhận cả id trần lẫn link dán vào (https://…/v/abc123XYz0, /file/abc123XYz0?v=2).
 * Trả null nếu không moi ra được id đúng khuôn 10 ký tự.
 */
export function parseItemId(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^[0-9A-Za-z]{10}$/.test(s)) return s;
  // Lấy đoạn cuối đường dẫn, bỏ query/hash rồi thử lại. Bắt buộc có "/" ngay trước id để
  // đoạn cuối phải dài ĐÚNG 10 ký tự — không thì link tận cùng bằng đoạn 11 ký tự sẽ bị
  // cắt lấy 10 ký tự cuối, tra ra một id khác rồi báo "đã xoá", sai mà nghe rất thật.
  const m = s.replace(/[?#].*$/, "").replace(/\/+$/, "").match(/\/([0-9A-Za-z]{10})$/);
  return m ? m[1] : null;
}

/** Một mục tìm được — dùng chung cho tra theo id lẫn tìm theo tiêu đề. */
export interface FoundLive {
  type: "image" | "video";
  title: string | null;
  createdAt: number;
  url: string;
}
export interface FoundItem {
  id: string;
  /** Còn trên cloud hay không. null = đã xoá, chỉ còn bản sao dưới máy (nếu có). */
  live: FoundLive | null;
  copies: ArchivedItem[];
}

/**
 * Tìm theo tiêu đề. Server tra cả bảng nội dung còn sống lẫn sổ kho, nên mục đã xoá khỏi
 * cloud mà còn bản sao dưới máy vẫn tìm ra được — đúng thứ người ta cần khi đi tìm lại.
 */
export async function searchTitle(q: string, limit = 50): Promise<{ results: FoundItem[]; truncated: boolean }> {
  const res = await fetchRetry(
    `${WORKER_URL}/api/search?q=${encodeURIComponent(q)}&limit=${limit}`,
    { headers: authHeaders() }
  );
  if (!res.ok) throw new Error(`Không tìm được (HTTP ${res.status})`);
  const data = await res.json();
  return { results: Array.isArray(data?.results) ? data.results : [], truncated: !!data?.truncated };
}

export interface IdLookup {
  id: string;
  /** Còn trên cloud hay không. null = đã xoá, link cũ đang chết. */
  live: ItemDetail | null;
  /** Các kho dưới máy đang giữ bản sao của mục này. */
  copies: ArchivedItem[];
}

/**
 * Tra một id: còn sống thì trả kèm link, đã xoá thì trả các kho đang giữ bản sao.
 * Hai câu hỏi này độc lập nhau nên hỏi song song; mục còn sống vẫn có thể đồng thời có
 * bản sao dưới máy (lưu về máy nhưng chưa xoá, hoặc đã khôi phục lại).
 */
export async function lookupId(id: string): Promise<IdLookup> {
  const [live, copies] = await Promise.all([
    (async (): Promise<ItemDetail | null> => {
      const res = await fetchRetry(`${WORKER_URL}/api/items/${id}`, { headers: authHeaders() });
      if (res.status === 404) return null; // đã xoá — đây là câu trả lời, không phải lỗi
      if (!res.ok) throw new Error(`Không tra được mục (HTTP ${res.status})`);
      return res.json();
    })(),
    getArchivedItems({ item: id }),
  ]);
  return { id, live, copies };
}

export async function deleteArchiveStore(id: string): Promise<void> {
  const res = await fetchRetry(`${WORKER_URL}/api/archives/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`Không xoá được khỏi sổ (HTTP ${res.status})`);
}

export interface StorageItemsPage {
  total: number;
  totalBytes: number;
  truncated: boolean;
  items: StorageItem[];
}

export interface StorageSyncResult {
  updated: number;
  missingFiles: number;
  scannedObjects: number;
  listOperations: number;
  orphan: { count: number; bytes: number };
}

export interface PurgeResult {
  deleted: number;
  bytesFreed: number;
  hasMore: boolean;
  orphansDeleted?: number;
}

/** Dung lượng đang chiếm, gom theo từng ngày (cắt mốc ngày theo giờ máy người dùng). */
export async function getStorageOverview(): Promise<StorageOverview> {
  const tz = -new Date().getTimezoneOffset(); // phút lệch so với UTC (VN = +420)
  const res = await fetchRetry(`${WORKER_URL}/api/storage?tz=${tz}`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Không tải được dung lượng (HTTP ${res.status})`);
  return res.json();
}

/** Các mục trong một khoảng thời gian, sắp xếp mục nặng nhất trước. */
export async function getStorageItems(from: number, to: number, limit = 300): Promise<StorageItemsPage> {
  const res = await fetchRetry(
    `${WORKER_URL}/api/storage/items?from=${from}&to=${to}&limit=${limit}`,
    { headers: authHeaders() }
  );
  if (!res.ok) throw new Error(`Không tải được danh sách (HTTP ${res.status})`);
  return res.json();
}

/** Quét R2 để điền dung lượng cho dữ liệu cũ và phát hiện file rác. */
export async function syncStorage(): Promise<StorageSyncResult> {
  const res = await fetchRetry(`${WORKER_URL}/api/storage/sync`, {
    method: "POST",
    headers: { ...authHeaders(), "Content-Type": "application/json" },
    body: "{}",
  });
  if (!res.ok) throw new Error(`Đồng bộ thất bại (HTTP ${res.status})`);
  return res.json();
}

async function postPurge(body: Record<string, unknown>): Promise<PurgeResult> {
  const res = await fetchRetry(`${WORKER_URL}/api/storage/purge`, {
    method: "POST",
    headers: { ...authHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Xoá thất bại (HTTP ${res.status})`);
  return res.json();
}

// Worker xử lý tối đa 2.000 mục mỗi lượt → gọi lại tới khi hết (hasMore = false).
async function purgeAll(body: Record<string, unknown>): Promise<PurgeResult> {
  let deleted = 0;
  let bytesFreed = 0;
  for (let round = 0; round < 25; round++) {
    const r = await postPurge(body);
    deleted += r.deleted;
    bytesFreed += r.bytesFreed;
    if (!r.hasMore) return { deleted, bytesFreed, hasMore: false };
  }
  return { deleted, bytesFreed, hasMore: true };
}

/** Xoá mọi nội dung tạo trong khoảng [from, to]. */
export function purgeRange(from: number, to: number): Promise<PurgeResult> {
  return purgeAll({ from, to });
}

/** Xoá các mục được chọn (theo id). */
export async function purgeIds(ids: string[]): Promise<PurgeResult> {
  let deleted = 0;
  let bytesFreed = 0;
  // Cắt sẵn thành lô 2.000 — mỗi lời gọi worker chỉ nhận ngần đó.
  for (let i = 0; i < ids.length; i += 2000) {
    const r = await postPurge({ ids: ids.slice(i, i + 2000) });
    deleted += r.deleted;
    bytesFreed += r.bytesFreed;
  }
  return { deleted, bytesFreed, hasMore: false };
}

/** Dọn file trên R2 không còn bản ghi tương ứng (rác do xoá hụt trước đây). */
export function purgeOrphans(): Promise<PurgeResult> {
  return postPurge({ orphans: true });
}

// Tải một URL ảnh về dạng data URL (để mở lại trong editor khi sửa)
export async function fetchAsDataUrl(url: string): Promise<string> {
  const res = await fetchRetry(url);
  if (!res.ok) throw new Error(`Không tải được ảnh gốc (HTTP ${res.status})`);
  const blob = await res.blob();
  return await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as string);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}
