const { HttpError } = require("./core");

const EMAIL_BASE_URL = "https://integrations.emergentagent.com";
const EMAIL_KEY = process.env.EMERGENT_EMAIL_KEY || "";
const EMAIL_FROM_NAME = process.env.EMAIL_FROM_NAME || "TAQVION HMS";

const esc = (s) =>
  String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

async function sendEmail({ to, subject, html }) {
  if (!EMAIL_KEY) {
    throw new HttpError(503, "Email delivery is not configured");
  }
  const resp = await fetch(`${EMAIL_BASE_URL}/api/v1/email/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Email-Key": EMAIL_KEY },
    body: JSON.stringify({ to: [to], subject, html, from_name: EMAIL_FROM_NAME }),
  });
  if (!resp.ok) {
    throw new HttpError(502, "Failed to send email");
  }
  const data = await resp.json();
  return data.id;
}

function otpHtml(name, code) {
  return (
    `<table role="presentation" width="100%"><tr><td style="padding:24px;font-family:Arial,sans-serif;color:#0B1B3A">` +
    `<h2 style="margin:0 0 12px">TAQVION HMS sign-in code</h2>` +
    `<p>Hi ${esc(name)}, use this one-time code to finish signing in:</p>` +
    `<p style="font-size:28px;letter-spacing:6px;font-weight:bold">${esc(code)}</p>` +
    `<p>The code expires in 10 minutes. If you did not try to sign in, inform your hospital administrator.</p>` +
    `<p style="font-size:12px;color:#888">Sent by ${esc(EMAIL_FROM_NAME)}. Never share this code with anyone.</p>` +
    `</td></tr></table>`
  );
}

module.exports = { sendEmail, otpHtml };
