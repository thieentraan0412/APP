import type { AiPrefs } from "../lib/ai";
import type { AiUsage } from "../lib/api";

interface Props {
  prefs: AiPrefs;
  onChange: (change: Partial<AiPrefs>) => void;
  /** null = chưa đọc được (mất mạng, hoặc máy chủ chưa cập nhật). */
  usage: AiUsage | null;
}

const PenIcon = (
  <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </svg>
);
const num = (n: number) => new Intl.NumberFormat("vi-VN").format(Math.round(n));

export function AiCard({ prefs, onChange, usage }: Props) {
  return (
    <section className="settings-card">
      <div className="settings-card-head">
        <div className="settings-card-icon">{PenIcon}</div>
        <div className="settings-card-heading">
          <h3 className="settings-card-title">AI viết lại nội dung</h3>
          <p className="settings-card-desc">
            Sửa câu chữ trong form bug và Danh sách bug cho gọn, đúng chính tả. Chỉ gửi chữ của các cột có “Viết lại”
            và, khi bật tự điền, giá trị cũ của các cột có “Điền khi trống”; ảnh, video và link không bao giờ được gửi.
          </p>
        </div>
      </div>
      <div className="settings-card-body">
        <div className="setting-row">
          <span className="setting-label" id="ai-on">Cho phép dùng AI trên máy này</span>
          <label className="switch" title={prefs.enabled ? "Đang bật" : "Đang tắt"}>
            <input type="checkbox" aria-labelledby="ai-on" checked={prefs.enabled} onChange={(e) => onChange({ enabled: e.target.checked })} />
            <span className="switch-slider" />
          </label>
        </div>
        <div className="setting-row">
          <span>
            <span className="setting-label" id="ai-fill">Tự điền ô trống khi viết lại</span>
            <span className="setting-sub">Đề xuất từ giá trị bạn từng nhập. Chọn cột áp dụng ở mục Cột bug Excel</span>
          </span>
          <label className="switch" title={prefs.fill ? "Đang bật" : "Đang tắt"}>
            <input
              type="checkbox"
              aria-labelledby="ai-fill"
              checked={prefs.fill}
              disabled={!prefs.enabled}
              onChange={(e) => onChange({ fill: e.target.checked })}
            />
            <span className="switch-slider" />
          </label>
        </div>
        <div className="setting-row">
          <span>
            <span className="setting-label" id="ai-gemini">Dùng thêm Gemini khi Cloudflare hết lượt</span>
            <span className="setting-sub">Google có thể dùng nội dung để cải thiện sản phẩm</span>
          </span>
          <label className="switch" title={prefs.gemini ? "Đang bật" : "Đang tắt"}>
            <input
              type="checkbox"
              aria-labelledby="ai-gemini"
              checked={prefs.gemini}
              disabled={!prefs.enabled}
              onChange={(e) => onChange({ gemini: e.target.checked })}
            />
            <span className="switch-slider" />
          </label>
        </div>
      </div>
      <div className="settings-card-footer">
        <span className="settings-hint">
          {usage
            ? `Hôm nay bạn đã dùng ${num(usage.mine.calls)} lượt · ${num(usage.mine.tokens)} token`
            : "Chưa đọc được mức dùng hôm nay"}
        </span>
      </div>
    </section>
  );
}
