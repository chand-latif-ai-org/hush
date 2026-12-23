import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanCode, friendlyAuthError, looksLikeCode } from "../src/lib/authText";

test("codes are cleaned to digits and checked", () => {
  assert.equal(cleanCode(" 123 456 "), "123456");
  assert.equal(cleanCode("Code: 98-76-54"), "987654");
  assert.ok(looksLikeCode("123456"));
  assert.ok(looksLikeCode("12345678"));
  assert.ok(!looksLikeCode("12345"));
});

test("sign-in errors are in plain words", () => {
  assert.match(friendlyAuthError("Token has expired or is invalid", 403), /wrong or has expired/);
  assert.match(friendlyAuthError("email rate limit exceeded", 429), /Too many sign-in emails/);
  assert.equal(friendlyAuthError("For security purposes, you can only request this after 42 seconds.", 400), "Please wait 42 seconds before asking for another email.");
  assert.equal(friendlyAuthError("Invalid login credentials", 400), "Invalid login credentials");
});
