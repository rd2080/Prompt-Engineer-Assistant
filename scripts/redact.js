"use strict";

// One set of secret patterns, shared by the run log and project memory, so the
// two cannot drift apart. A best effort, not a guarantee.

const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[redacted private key]"], // also a truncated block
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, "[redacted key]"],
  [/\b(?:sk|pk|rk)[_-](?:live|test)[_-][A-Za-z0-9]{16,}/g, "[redacted key]"], // Stripe uses underscores
  [/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}/g, "[redacted token]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[redacted key]"],
  [/\bAIza[0-9A-Za-z_-]{35}/g, "[redacted key]"], // Google API keys
  [/\bnpm_[A-Za-z0-9]{36}/g, "[redacted token]"], // npm access tokens
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "[redacted token]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[redacted token]"], // JWTs
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g, "Bearer [redacted]"],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"']+:)[^\s@/"']+@/gi, "$1[redacted]@"], // passwords in URLs
  [/\b(Basic)\s+[A-Za-z0-9+/=]{8,}/gi, "$1 [redacted]"], // Basic auth headers
  // Compound names (SECRET_KEY=..., db_password: ...) and multi-word values, to the end of the value.
  [/([\w-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[\w-]*["']?\s*[:=]\s*["']?)[^\n"',;}]{4,}/gi, "$1[redacted]"],
];

function redact(text) {
  return SECRET_PATTERNS.reduce((t, [re, to]) => t.replace(re, to), String(text == null ? "" : text));
}

// True when the text contains a secret-shaped value. Uses non-global copies, so
// repeated calls do not share a lastIndex.
function containsSecret(text) {
  const s = String(text == null ? "" : text);
  return SECRET_PATTERNS.some(([re]) => new RegExp(re.source, re.flags.replace("g", "")).test(s));
}

module.exports = { SECRET_PATTERNS, redact, containsSecret };
