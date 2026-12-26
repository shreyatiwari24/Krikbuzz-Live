import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { closeSharedRedis } from "../src/lib/redis.js";
import {
  generateCommentaryForBall,
  setAIProviderForTesting
} from "../src/services/ai.js";
import { simulateDelivery } from "../src/services/simulator.js";
import { cleanupTestMatch, createTestMatch } from "./helpers/testSetup.js";

describe("Grounded AI commentary and Ask the Match", () => {
  const app = createApp();
  const createdMatchIds: string[] = [];

  afterEach(() => {
    setAIProviderForTesting(null);
  });

  afterAll(async () => {
    for (const id of createdMatchIds) await cleanupTestMatch(id);
    await closeSharedRedis();
    await prisma.$disconnect();
  });

  it("answers score/extras questions from persisted facts and refuses unanswerable questions", async () => {
    const matchId = await createTestMatch({ maxOvers: 5, maxWickets: 10 });
    createdMatchIds.push(matchId);

    await simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 4 }, { skipAsyncCommentary: true });
    await simulateDelivery(matchId, { extraType: "WIDE" }, { skipAsyncCommentary: true });
    await simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 6 }, { skipAsyncCommentary: true });

    // No API key -> clearly labeled deterministic fallback
    setAIProviderForTesting({
      isConfigured: () => false,
      generate: async () => {
        throw new Error("Should not call");
      }
    });

    const scoreRes = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "What is the current score and run rate?" });
    expect(scoreRes.status).toBe(200);
    expect(scoreRes.body.answer).toContain("11/0");
    expect(scoreRes.body.answer).toContain("0.2");
    expect(scoreRes.body.source).toBe("FALLBACK");
    expect(scoreRes.body.refused).toBe(false);

    const extrasRes = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "How many extras and wides have been bowled?" });
    expect(extrasRes.status).toBe(200);
    expect(extrasRes.body.answer).toContain("1 extra");
    expect(extrasRes.body.answer).toContain("1 wide");

    const refusalWeather = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "Will it rain in the stadium later tonight?" });
    expect(refusalWeather.status).toBe(200);
    expect(refusalWeather.body.refused).toBe(true);
    expect(refusalWeather.body.answer.toLowerCase()).toContain("cannot answer");

    const refusalTrivia = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "What is the capital of France?" });
    expect(refusalTrivia.status).toBe(200);
    expect(refusalTrivia.body.refused).toBe(true);
  });

  it("handles AI provider failures gracefully for both commentary and Ask the Match", async () => {
    const matchId = await createTestMatch({ maxOvers: 5, maxWickets: 10 });
    createdMatchIds.push(matchId);

    const sim = await simulateDelivery(
      matchId,
      { extraType: "NONE", runsOffBat: 6 },
      { skipAsyncCommentary: true }
    );

    setAIProviderForTesting({
      isConfigured: () => true,
      generate: async () => {
        throw new Error("Simulated timeout");
      }
    });

    const commentary = await generateCommentaryForBall(sim.ball, "Alpha XI", "Beta XI");
    expect(commentary.source).toBe("FALLBACK");
    expect(commentary.commentary).toContain("Six!");

    const askRes = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "What is the current score?" });
    expect(askRes.status).toBe(200);
    expect(askRes.body.source).toBe("FALLBACK");
    expect(askRes.body.answer).toContain("6/0");
    expect(askRes.body.disclaimer).toBeTruthy();
  });

  it("passes only verified database facts to Gemini when configured", async () => {
    const matchId = await createTestMatch({ maxOvers: 5, maxWickets: 10 });
    createdMatchIds.push(matchId);

    await simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 4 }, { skipAsyncCommentary: true });

    let capturedPrompt = "";
    setAIProviderForTesting({
      isConfigured: () => true,
      generate: async (opts) => {
        capturedPrompt = opts.prompt;
        return JSON.stringify({
          refused: false,
          answer: "Alpha XI are 4/0 after 0.1 overs with 1 four."
        });
      }
    });

    const askRes = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "What is the current score?" });
    expect(askRes.status).toBe(200);
    expect(askRes.body.source).toBe("GEMINI");
    expect(askRes.body.answer).toBe("Alpha XI are 4/0 after 0.1 overs with 1 four.");
    expect(capturedPrompt).toContain('"runs":4');
    expect(capturedPrompt).toContain('"fours":1');
  });
});
