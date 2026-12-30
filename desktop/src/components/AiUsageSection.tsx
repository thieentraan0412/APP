import { useState, type ReactNode } from "react";
import type { AiProviderToday, AiUsage } from "../lib/api";
import { CF_FREE_NEURONS, cloudflareCallsLeft, loadGeminiRpd, saveGeminiRpd, whenText } from "../lib/ai";

const num = (n: number) => new Intl.NumberFormat("vi-VN").format(Math.round(n));

function Bar({ label, used, max, unit, children }: {
  label: string; used: number; max: number; unit: string; children: ReactNode;
}) {
  const pct = Math.min(100, (used / max) * 100);
  const color = pct >= 90 ? "#dc2626" : pct >= 70 ? "#b45309" : "#15803d";
  return (
    <div className="usage-quota">
      <div className="usage-quota-head">
        <span>{label}</span>
        <b style={{ color }}>{pct >= 90 && "Sắp hết · "}{pct.toFixed(pct > 0 && pct < 1 ? 2 : 0).replace(".", ",")}%</b>
      </div>
      <div className="usage-quota-value">{num(used)}<span> / {num(max)} {unit}</span></div>
      <div className="usage-progress"><div style={{ width: `${Math.max(pct, used > 0 ? 1 : 0)}%`, background: color }} /></div>
      <div className="usage-quota-note">{children}</div>
    </div>
  );
}

/** Số đã dùng của phần không có trần nên không vẽ thanh phần trăm. */
function Count({ label, calls, tokens, children }: { label: string; calls: number; tokens: number; children: ReactNode }) {
  return (
    <div className="usage-quota">
      <div className="usage-quota-head"><span>{label}</span></div>
      <div className="usage-quota-value">{num(calls)}<span> lượt · {num(tokens)} token</span></div>
      <div className="usage-quota-note">{children}</div>
    </div>
  );
}

function ProviderRow({ name, p }: { name: string; p: AiProviderToday }) {
  const tokens = p.input + p.output;
  return (
    <tr>
      <th scope="row">{name}</th>
      <td>{num(p.ok)}</td>
      <td>{num(p.errors)}</td>
      <td>{num(p.input)}</td>
      <td>{num(p.output)}</td>
      <td>{p.calls > 0 ? num(tokens / p.calls) : "—"}</td>
    </tr>
  );
}

/** 30 ngày gần nhất, ngày không gọi AI vẫn có cột trống để trục thời gian không bị dồn. */
function lastDays(usage: AiUsage) {
  return Array.from({ length: 30 }, (_, i) => {
    const day = new Date(Date.now() - (29 - i) * 86_400_000).toISOString().slice(0, 10);
    const of = (p: string) => usage.days.find((d) => d.day === day && d.provider === p)?.tokens ?? 0;
    return { day, cloudflare: of("cloudflare"), gemini: of("gemini") };
  });
}

export function AiUsageSection({ usage, loading }: { usage: AiUsage | null; loading: boolean }) {
  const days = usage ? lastDays(usage) : [];
  const maxDay = Math.max(1, ...days.map((d) => d.cloudflare + d.gemini));
  const total = days.reduce((n, d) => n + d.cloudflare + d.gemini, 0);
  const estimated = usage ? usage.cloudflare.estimated + usage.gemini.estimated : 0;
  const [geminiRpd, setGeminiRpd] = useState(loadGeminiRpd);
  const cf = usage?.cloudflare;
  const left = usage ? cloudflareCallsLeft(usage) : null;
  const geminiState = !usage ? null
    : !usage.gemini.configured ? "Chưa đặt key Gemini trên máy chủ"
    : usage.gemini.blockedUntil ? `Gemini từ chối vị trí của Worker, thử lại lúc ${whenText(usage.gemini.blockedUntil)}`
    : null;
  const rpdField = (
    <label className="ai-rpd">
      Lượt miễn phí/ngày
      <input
        className="bug-input"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="Chưa nhập"
        defaultValue={geminiRpd || ""}
        // Nhận số khi gõ xong: nhận từng phím thì thẻ đổi dạng ngay chữ số đầu và ô mất con trỏ.
        onBlur={(e) => {
          const n = Number(e.target.value.replace(/\D/g, "").slice(0, 7));
          e.target.value = n ? String(n) : "";
          setGeminiRpd(n);
          saveGeminiRpd(n);
        }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      />
    </label>
  );

  return (
    <section className="usage-today">
      <div className="usage-billing-head">
        <span className="usage-eyebrow">AI VIẾT LẠI NỘI DUNG · HÔM NAY</span>
        <h2>Đã dùng bao nhiêu trong phần miễn phí</h2>
        <p>
          Tính cho cả nhóm. Token là số thật mỗi dịch vụ trả về sau từng lượt; neuron tính từ token theo bảng giá Cloudflare.
          Lượt gọi từ nơi khác ngoài app này không có trong đây. Không lưu nội dung bug.
        </p>
      </div>
      {!usage || !cf ? (
        <div className="usage-today-empty">
          {loading ? "Đang tải…" : "Chưa đọc được số liệu AI. Bấm Làm mới; nếu vẫn vậy thì máy chủ chưa được cập nhật."}
        </div>
      ) : (
        <>
          <div className="usage-today-grid usage-today-grid--ai">
            <Bar label="Cloudflare AI" used={cf.neurons} max={CF_FREE_NEURONS} unit="neuron miễn phí/ngày">
              {cf.maxNeurons === 0 || cf.maxTokens === 0
                ? "Đang tắt trong Cài đặt"
                : <>
                    {left === null ? "Chưa có lượt nào hôm nay để ước tính" : `Còn khoảng ${num(left)} lượt nữa trong hôm nay`}
                    <br />App tự dừng ở {num(cf.maxNeurons)} neuron hoặc {num(cf.maxTokens)} token (đã dùng {num(cf.input + cf.output)})
                  </>}
              <br />Làm mới lúc {whenText(cf.resetAt)}
            </Bar>
            {geminiRpd > 0 ? (
              <Bar label="Gemini" used={usage.gemini.calls} max={geminiRpd} unit="lượt miễn phí/ngày">
                Còn khoảng {num(Math.max(0, geminiRpd - usage.gemini.calls))} lượt · đã dùng {num(usage.gemini.input + usage.gemini.output)} token
                <br />{geminiState ?? `Làm mới lúc ${whenText(usage.gemini.resetAt)}`}
                {rpdField}
              </Bar>
            ) : (
              <Count label="Gemini" calls={usage.gemini.calls} tokens={usage.gemini.input + usage.gemini.output}>
                {geminiState ?? "Google không công bố số lượt miễn phí. Xem số “RPD” trong AI Studio rồi nhập vào đây để tính %"}
                {rpdField}
              </Count>
            )}
            <Count label="Riêng bạn" calls={usage.mine.calls} tokens={usage.mine.tokens}>
              Đã nằm trong số của cả nhóm, không có giới hạn riêng
            </Count>
          </div>

          <div className="ai-table-wrap">
            <table className="ai-table">
              <thead>
                <tr><th scope="col">Dịch vụ</th><th scope="col">Thành công</th><th scope="col">Lỗi</th><th scope="col">Token gửi</th><th scope="col">Token nhận</th><th scope="col">Token / lượt</th></tr>
              </thead>
              <tbody>
                <ProviderRow name="Cloudflare AI" p={usage.cloudflare} />
                <ProviderRow name="Gemini" p={usage.gemini} />
              </tbody>
            </table>
          </div>
          {estimated > 0 && <p className="ai-chart-note">Có {num(estimated)} lượt dịch vụ không trả số token nên được ước tính.</p>}

          {total === 0 ? (
            <div className="usage-today-empty">Chưa có lượt AI nào trong 30 ngày qua.</div>
          ) : (
            <>
              <div className="ai-chart-head">
                <b>Token mỗi ngày, 30 ngày qua</b>
                <span><i className="ai-key ai-key--cloudflare" />Cloudflare AI</span>
                <span><i className="ai-key ai-key--gemini" />Gemini</span>
                <span className="ai-chart-max">Cao nhất {num(maxDay)} token/ngày</span>
              </div>
              <div className="ai-chart" role="img" aria-label={`Tổng ${num(total)} token trong 30 ngày qua, cao nhất ${num(maxDay)} token một ngày`}>
                {days.map((d) => (
                  <div key={d.day} className="ai-chart-col" title={`${d.day.split("-").reverse().join("/")} · Cloudflare ${num(d.cloudflare)} · Gemini ${num(d.gemini)} token`}>
                    {d.gemini > 0 && <div className="ai-key--gemini" style={{ height: `${(d.gemini / maxDay) * 100}%` }} />}
                    {d.cloudflare > 0 && <div className="ai-key--cloudflare" style={{ height: `${(d.cloudflare / maxDay) * 100}%` }} />}
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
