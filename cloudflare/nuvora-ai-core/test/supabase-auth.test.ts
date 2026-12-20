import { afterEach, describe, expect, it, vi } from "vitest";
import { authenticateAndAuthorize, isUuid } from "../src/services/supabase-auth";
import type { Env } from "../src/types";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";

const env = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
  NUVORA_AGENT: {} as DurableObjectNamespace,
  AI: { run: vi.fn() }
} as unknown as Env;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("isUuid", () => {
  it("accepts a canonical UUID", () => {
    expect(isUuid(USER_ID)).toBe(true);
  });

  it("rejects malformed identifiers", () => {
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid(null)).toBe(false);
    expect(isUuid(123)).toBe(false);
  });
});

describe("authenticateAndAuthorize", () => {
  it("rejects requests without a bearer token without calling Supabase", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await authenticateAndAuthorize(
      new Request("https://nuvora.example/v1/chat"), env, WORKSPACE_ID
    );
    expect("response" in result).toBe(true);
    if ("response" in result) expect(result.response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("authenticates the user and authorizes requested workspace membership", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: USER_ID, email: "user@example.com" }))
      .mockResolvedValueOnce(Response.json([
        { workspace_id: WORKSPACE_ID, workspace_name: "Test", workspace_slug: "test", role_code: "owner" }
      ]));
    vi.stubGlobal("fetch", fetchMock);
    const result = await authenticateAndAuthorize(
      new Request("https://nuvora.example/v1/chat", {
        headers: { authorization: "Bearer test-user-token" }
      }), env, WORKSPACE_ID
    );
    expect("response" in result).toBe(false);
    if (!("response" in result)) expect(result.user.id).toBe(USER_ID);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe("https://example.supabase.co/auth/v1/user");
    expect(fetchMock.mock.calls[1][0]).toBe("https://example.supabase.co/rest/v1/rpc/crm_list_my_workspaces");
  });

  it("rejects a user who is not a member of the requested workspace", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: USER_ID }))
      .mockResolvedValueOnce(Response.json([
        { workspace_id: "33333333-3333-4333-8333-333333333333" }
      ]));
    vi.stubGlobal("fetch", fetchMock);
    const result = await authenticateAndAuthorize(
      new Request("https://nuvora.example/v1/chat", {
        headers: { authorization: "Bearer test-user-token" }
      }), env, WORKSPACE_ID
    );
    expect("response" in result).toBe(true);
    if ("response" in result) expect(result.response.status).toBe(403);
  });
});
