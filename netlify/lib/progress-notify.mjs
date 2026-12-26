// Server-side desk alert helper for /progress/ live portal events.
// Sends non-blocking alerts ONLY to the Inner Turn desk (never to managers or cleaners).
import { formatAedt } from "./progress-data.mjs";

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function sendDeskAlert({ subject, lines = [], replyTo = "" }) {
  try {
    const apiKey = process.env.RESEND_API_KEY;
    const to = process.env.PROGRESS_DESK_ALERT_EMAIL || "desk@innerturn.com.au";
    const from =
      process.env.PROGRESS_AUTH_FROM ||
      process.env.DESK_AGENT_FROM ||
      "Inner Turn Portal <agent@innerturn.com.au>";
    const origin = (process.env.PROGRESS_PORTAL_ORIGIN || "https://www.innerturn.com.au").replace(/\/+$/, "");
    const deskUrl = origin + "/progress/on-file.html";
    const nowAedt = formatAedt(new Date());

    if (!apiKey) {
      console.log(JSON.stringify({ kind: "progress-desk-alert-skipped", reason: "no_api_key", subject }));
      return { sent: false, reason: "no_api_key" };
    }

    const cleanSubject = String(subject || "Inner Turn Portal Update").replace(/[\r\n]+/g, " ").trim().slice(0, 180);
    const cleanLines = (Array.isArray(lines) ? lines : [String(lines || "")])
      .map((l) => String(l || "").replace(/[\r\n]+/g, " ").trim())
      .filter(Boolean);

    const text = [
      cleanSubject,
      "Time: " + nowAedt,
      "",
      ...cleanLines,
      "",
      "Open Desk Directory: " + deskUrl,
      "",
      "Inner Turn Portal Desk Alert (automated)"
    ].join("\n");

    const listHtml = cleanLines
      .map((l) => '<li style="margin:0 0 6px;">' + escapeHtml(l) + "</li>")
      .join("");

    const html = `<!DOCTYPE html>
<html lang="en-AU">
<body style="margin:0;padding:20px;background:#f6f5f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#171717;line-height:1.5;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e6e3dc;border-radius:14px;padding:22px;">
    <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#184e3b;">Inner Turn Portal · Desk Alert</p>
    <h1 style="margin:0 0 8px;font-size:18px;color:#171717;">${escapeHtml(cleanSubject)}</h1>
    <p style="margin:0 0 14px;font-size:13px;color:#64625d;">Logged ${escapeHtml(nowAedt)}</p>
    <ul style="margin:0 0 18px;padding-left:18px;font-size:14px;color:#171717;">${listHtml}</ul>
    <p style="margin:0 0 14px;">
      <a href="${escapeHtml(deskUrl)}" style="display:inline-block;background:#184e3b;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 16px;border-radius:10px;font-size:14px;">Open Desk Directory</a>
    </p>
    <p style="margin:0;font-size:12px;color:#64625d;">Internal desk alert only. Reply to respond to the acting party.</p>
  </div>
</body>
</html>`;

    const payload = {
      from,
      to: [to],
      reply_to: replyTo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo) ? replyTo : "desk@innerturn.com.au",
      subject: cleanSubject,
      text,
      html
    };

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      console.error("progress-notify: Resend error", res.status, errBody.slice(0, 200));
      return { sent: false, reason: "resend_http_" + res.status };
    }
    return { sent: true };
  } catch (err) {
    console.error("progress-notify: sendDeskAlert failed", err?.message);
    return { sent: false, reason: "exception" };
  }
}
