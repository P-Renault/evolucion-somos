import { describe, expect, it } from "vitest";
import { AGENTS, getAgent, publicAgentCatalog } from "../src/agents/registry";

const EXPECTED_IDS = ["coordinator", "commercial", "financial", "operational", "marketing", "support", "analytics"];

describe("NUVORA agent registry", () => {
  it("matches the seven agent codes registered in Supabase", () => {
    expect(Object.keys(AGENTS).sort()).toEqual([...EXPECTED_IDS].sort());
  });

  it("grants cross-module read capability while keeping the registry non-writing", () => {
    for (const agent of Object.values(AGENTS)) {
      expect(agent.permissions).toContain("context:read");
      expect(agent.permissions).toContain("modules:read");
      expect(agent.permissions).not.toContain("modules:write");
    }
  });

  it("filters the public catalog to the effective allowed IDs", () => {
    expect(publicAgentCatalog(new Set(["coordinator", "analytics"])).map(agent => agent.id))
      .toEqual(["coordinator", "analytics"]);
  });

  it("rejects unknown and inherited object property names", () => {
    expect(getAgent("strategy")).toBeNull();
    expect(getAgent("toString")).toBeNull();
  });
});
