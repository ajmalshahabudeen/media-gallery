import { expect, test } from "bun:test";
import {
  decodeRedgifsJwtPayload,
  extractRedgifsUsername,
  isGuestRedgifsToken,
} from "./redgifs-jwt";

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature`;
}

test("isGuestRedgifsToken rejects RedGifs /v2/auth/temporary client/... tokens", () => {
  const tempToken = makeJwt({
    iss: "auth-service",
    aud: "https://api.redgifs.com",
    azp: "1823c31f7d3-745a-6589-0005-d8e8fe0a44c2",
    sub: "client/1823c31f7d3-745a-6589-0005-d8e8fe0a44c2",
    scopes: "read",
    valid_agent: "Mozilla/5.0",
  });

  expect(isGuestRedgifsToken(tempToken)).toBe(true);
  expect(extractRedgifsUsername(tempToken)).toBeNull();
});

test("isGuestRedgifsToken rejects malformed, empty, or temporary/guest subjects", () => {
  expect(isGuestRedgifsToken("not-a-jwt")).toBe(true);
  expect(isGuestRedgifsToken("")).toBe(true);
  expect(isGuestRedgifsToken(makeJwt({ sub: "temporary-user" }))).toBe(true);
  expect(isGuestRedgifsToken(makeJwt({ scopes: "read" }))).toBe(true);
});

test("isGuestRedgifsToken accepts genuine logged-in user JWTs", () => {
  const userToken = makeJwt({
    iss: "auth-service",
    sub: "user/demo_creator",
    username: "demo_creator",
    scopes: "read write",
  });

  expect(decodeRedgifsJwtPayload(userToken)?.username).toBe("demo_creator");
  expect(isGuestRedgifsToken(userToken)).toBe(false);
  expect(extractRedgifsUsername(userToken)).toBe("demo_creator");
});
