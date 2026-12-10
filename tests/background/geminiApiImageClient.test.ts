import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractGeminiApiGeneratedImage,
  getGeminiApiModelMetadataLabel,
  runGeminiApiImageTranslate,
  toGeminiApiErrorMessage,
} from "../../apps/extension/src/background/geminiApiImageClient";
import { resolveGeminiApiImageModel } from "../../apps/extension/src/shared/config";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Gemini API image response parsing", () => {
  it("extracts the first inline image from camelCase inlineData", () => {
    const response = {
      candidates: [
        {
          content: {
            parts: [
              { text: "ignored" },
              {
                inlineData: {
                  mimeType: "image/png",
                  data: "abc123",
                },
              },
            ],
          },
        },
      ],
    };

    expect(extractGeminiApiGeneratedImage(response)).toEqual({
      base64: "abc123",
      contentType: "image/png",
    });
  });

  it("extracts inline images from snake_case inline_data", () => {
    const response = {
      candidates: [
        {
          content: {
            parts: [
              {
                inline_data: {
                  mime_type: "image/jpeg",
                  data: "xyz",
                },
              },
            ],
          },
        },
      ],
    };

    expect(extractGeminiApiGeneratedImage(response)).toEqual({
      base64: "xyz",
      contentType: "image/jpeg",
    });
  });

  it("maps quota errors to a Chinese API quota message", () => {
    expect(
      toGeminiApiErrorMessage(
        {
          error: {
            status: "RESOURCE_EXHAUSTED",
            message: "quota exceeded",
          },
        },
        429,
      ),
    ).toContain("额度不足");
  });

  it("maps Nano Banana display models to official Gemini API image models", () => {
    expect(resolveGeminiApiImageModel("nano_banana_3")).toBe("gemini-nano-banana-3");
    expect(resolveGeminiApiImageModel("nano_banana_2_1")).toBe("gemini-nano-banana-2.1");
    expect(resolveGeminiApiImageModel("nano_banana_2_lite")).toBe("gemini-3.1-flash-lite-image");
    expect(resolveGeminiApiImageModel("nano_banana_2")).toBe("gemini-3.1-flash-image");
    expect(resolveGeminiApiImageModel("nano_banana_pro")).toBe("gemini-3-pro-image");
    expect(getGeminiApiModelMetadataLabel("nano_banana_2")).toBe("Nano Banana API / Nano Banana 2");
    expect(getGeminiApiModelMetadataLabel("nano_banana_pro")).toBe("Nano Banana API / Nano Banana Pro");
    expect(getGeminiApiModelMetadataLabel("nano_banana_2_1")).toBe("Nano Banana API / Nano Banana 2.1");
    expect(getGeminiApiModelMetadataLabel("nano_banana_2_lite")).toBe("Nano Banana API / Nano Banana 2 Lite");
    expect(getGeminiApiModelMetadataLabel("nano_banana_3")).toBe("Nano Banana API / Nano Banana 3");
  });

  it.each(['prepared-model', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image', 'gemini-nano-banana-3'])('executes with the prepared %s, endpoint, and prompt', async (model) => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      candidates: [{
        content: {
          parts: [{ inlineData: { mimeType: 'image/png', data: 'translated' } }],
        },
      }],
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(runGeminiApiImageTranslate({
      imageBase64: 'source',
      contentType: 'image/png',
      filename: 'source.png',
      apiKey: 'secret',
      preparation: {
        provider: 'gemini-api',
        model,
        modelLabel: 'Prepared model',
        prompt: 'prepared prompt',
        baseUrl: 'https://prepared.example/v1beta/',
      },
    })).resolves.toMatchObject({
      base64: 'translated',
      metadata: { modelLabel: 'Prepared model' },
    });

    expect(fetchMock).toHaveBeenCalledWith(
      `https://prepared.example/v1beta/models/${model}:generateContent`,
      expect.objectContaining({
        headers: expect.objectContaining({ 'x-goog-api-key': 'secret' }),
        body: expect.stringContaining('prepared prompt'),
      }),
    );
  });
});
