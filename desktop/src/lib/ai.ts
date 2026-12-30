import { useState } from "react";
import type { AiUsage } from "./api";

// Tuỳ chọn AI của RIÊNG máy này (localStorage). Mức trần dùng chung thì nằm trên Worker.
export interface AiPrefs {
  enabled: boolean;
  /** Cho dùng Gemini khi Cloudflare hết lượt hoặc lỗi. */
  gemini: boolean;
  /** Đề xuất giá trị từng nhập cho các ô đang trống. */
  fill: boolean;
}

const KEY = "ai-prefs";
const DEFAULTS: AiPrefs = { enabled: true, gemini: true, fill: true };

function load(): AiPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null") as Partial<AiPrefs> | null;
    return { enabled: v?.enabled ?? DEFAULTS.enabled, gemini: v?.gemini ?? DEFAULTS.gemini, fill: v?.fill ?? DEFAULTS.fill };
  } catch {
    return DEFAULTS;
  }
}

export function useAiPrefs() {
  const [prefs, setPrefs] = useState<AiPrefs>(load);
  function update(change: Partial<AiPrefs>) {
    const next = { ...prefs, ...change };
    setPrefs(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
  }
  return [prefs, update] as const;
}

/**
 * Con số và đường link có trong bản cũ mà không còn trong bản AI viết. Đây là thứ quan trọng nhất
 * của một dòng bug và cũng là thứ mắt hay lướt qua.
 */
export function missingFacts(before: string, after: string): string[] {
  const urls = (before.match(/https?:\/\/\S+/g) ?? []).map((u) => u.replace(/[.,;:!?)\]]+$/, ""));
  const rest = urls.reduce((s, u) => s.replace(u, " "), before);
  const numbers = rest.match(/\d+(?:[.,:]\d+)*/g) ?? [];
  const kept = new Set(after.match(/\d+(?:[.,:]\d+)*/g) ?? []);
  return [...new Set([...urls.filter((u) => !after.includes(u)), ...numbers.filter((n) => !kept.has(n))])];
}

const ratio = (used: number, max: number) => (max > 0 ? used / max : 1);

/** Mức dùng Cloudflare = chỉ số nào gần trần hơn (neuron hay token). */
export function cloudflareRatio(u: AiUsage): number {
  return Math.max(ratio(u.cloudflare.neurons, u.cloudflare.maxNeurons), ratio(u.cloudflare.input + u.cloudflare.output, u.cloudflare.maxTokens));
}

/** Phần miễn phí của Workers AI mỗi ngày (developers.cloudflare.com/workers-ai/platform/pricing, 12/2026). */
export const CF_FREE_NEURONS = 10_000;

/** Còn khoảng bao nhiêu lượt Cloudflare trước khi app tự dừng, theo mức tốn trung bình hôm nay.
 *  null = hôm nay chưa có lượt nào để tính. */
export function cloudflareCallsLeft(u: AiUsage): number | null {
  const c = u.cloudflare;
  if (c.calls === 0 || c.neurons <= 0) return null;
  const byNeurons = (Math.min(c.maxNeurons, CF_FREE_NEURONS) - c.neurons) / (c.neurons / c.calls);
  const byTokens = (c.maxTokens - c.input - c.output) / ((c.input + c.output) / c.calls);
  return Math.max(0, Math.floor(Math.min(byNeurons, byTokens)));
}

// Google không công bố số lượt miễn phí của model đang dùng và không có API để đọc, chỉ hiện trong
// AI Studio. Người dùng chép số đó vào đây; chỉ để tính %, không chặn gì.
const GEMINI_RPD_KEY = "gemini-free-rpd";
export function loadGeminiRpd(): number {
  const n = Number(localStorage.getItem(GEMINI_RPD_KEY));
  return Number.isInteger(n) && n > 0 ? n : 0;
}
export function saveGeminiRpd(n: number) {
  try { localStorage.setItem(GEMINI_RPD_KEY, String(n)); } catch {}
}

/** Cloudflare từ 90% trần trong Cài đặt và không có Gemini đỡ phía sau. */
export function nearlyOut(u: AiUsage, prefs: AiPrefs): boolean {
  const geminiReady = prefs.gemini && u.gemini.configured && !u.gemini.blockedUntil;
  return cloudflareRatio(u) >= 0.9 && !geminiReady;
}

export const PROVIDER_NAME = { cloudflare: "Cloudflare AI", gemini: "Gemini" } as const;

/** "7:00 hôm nay" / "7:00 ngày mai" theo giờ máy. */
export function whenText(ms: number): string {
  const d = new Date(ms);
  const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `${time} hôm nay`;
  if (days === 1) return `${time} ngày mai`;
  return `${time} ngày ${d.getDate()}/${d.getMonth() + 1}`;
}
