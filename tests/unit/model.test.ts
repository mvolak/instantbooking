import { describe, expect, it } from "vitest";
import { createLanguageModel } from "@/ai/model";

describe("createLanguageModel", () => {
  it("routes a gateway config through Vercel AI Gateway as a plain model id", () => {
    expect(createLanguageModel({ provider: "gateway", model: "anthropic/claude-haiku-5.5" })).toBe(
      "anthropic/claude-haiku-5.5",
    );
  });

  it("builds a direct Anthropic model for an anthropic config", () => {
    const model = createLanguageModel({ provider: "anthropic", model: "claude-haiku-5-5" });
    expect(model).toMatchObject({ provider: "anthropic.messages", modelId: "claude-haiku-5-5" });
  });
});
