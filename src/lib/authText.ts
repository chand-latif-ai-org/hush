// Plain words for Supabase sign-in errors, and code clean-up. No imports, easy to test.

/** Digits only, so a pasted "123 456" or "Code: 123456" still works. */
export function cleanCode(input: string): string {
  return input.replace(/\D/g, "").slice(0, 10);
}

/** Supabase sends 6 digits by default; a project can be set to send up to 10. */
export function looksLikeCode(code: string): boolean {
  return /^\d{6,10}$/.test(code);
}

export function friendlyAuthError(message: string, status?: number): string {
  const m = message.toLowerCase();
  if (m.includes("expired") || (m.includes("invalid") && (m.includes("token") || m.includes("otp") || m.includes("code")))) {
    return "That code is wrong or has expired. Use the code from the newest email, or send a new one.";
  }
  if (status === 429 || m.includes("rate limit") || m.includes("too many")) {
    return "Too many sign-in emails were sent in the last hour. Wait a while, or sign in with your password.";
  }
  const wait = /after (\d+) seconds?/.exec(m);
  if (wait) return `Please wait ${wait[1]} seconds before asking for another email.`;
  if (m.includes("failed to fetch") || m.includes("network")) return "You seem to be offline. Check your connection and try again.";
  if (m.includes("signups not allowed") || m.includes("signup is disabled")) return "There's no account for that email yet. Create one with a password first.";
  return message;
}
