import { GEMINI_FREE_MODELS, GROQ_FREE_MODELS } from 'hoggish-assistant/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { createReviewReplyWriter } = await import('./replyWriter');

const REVIEW = { name: 'accounts/1/locations/2/reviews/r', reviewerName: 'Aziz', starRating: 5, comment: 'Zo‘r', createTime: null, hasReply: false };

describe('createReviewReplyWriter', () => {
  it('is off without a model key', () => {
    expect(createReviewReplyWriter({})).toBeNull();
  });

  it('returns the cleaned model reply', async () => {
    const generate = vi.fn(async () => ({ text: ' "Rahmat, Aziz!" ' }));
    const write = createReviewReplyWriter({ ANTHROPIC_API_KEY: 'test' }, generate)!;
    await expect(write(REVIEW, 'Pixel Gaming')).resolves.toBe('Rahmat, Aziz!');
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ prompt: expect.stringContaining('Club: Pixel Gaming') }));
  });

  it('throws the model error when every model fails', async () => {
    const generate = vi.fn(async () => { throw new Error('overloaded'); });
    const write = createReviewReplyWriter({ ANTHROPIC_API_KEY: 'test' }, generate)!;
    await expect(write(REVIEW, 'Pixel Gaming')).rejects.toThrow('overloaded');
  });

  it('moves to the next model when one hangs past the timeout', async () => {
    const generate = vi.fn((options: { abortSignal?: AbortSignal }) => generate.mock.calls.length === 1
      ? new Promise<{ text: string }>((_, reject) => options.abortSignal?.addEventListener('abort', () => reject(new Error('aborted'))))
      : Promise.resolve({ text: 'Rahmat!' }));
    const write = createReviewReplyWriter({ GEMINI_API_KEY: 'test' }, generate, 20)!;
    await expect(write(REVIEW, 'Pixel Gaming')).resolves.toBe('Rahmat!');
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[0][0].abortSignal).toBeInstanceOf(AbortSignal);
  });

  it('asks Groq when every Gemini model fails, and never Claude, which costs money', async () => {
    const asked: string[] = [];
    const generate = vi.fn(async ({ model }: { model: unknown }) => {
      const { modelId } = model as { modelId: string };
      asked.push(modelId);
      if (asked.length <= GEMINI_FREE_MODELS.length) throw new Error('quota');
      return { text: 'Rahmat!' };
    });
    const keys = { GEMINI_API_KEY: 'test', GROQ_API_KEY: 'test', ANTHROPIC_API_KEY: 'test' };
    await expect(createReviewReplyWriter(keys, generate)!(REVIEW, 'Pixel Gaming')).resolves.toBe('Rahmat!');
    const chain = [...GEMINI_FREE_MODELS, ...GROQ_FREE_MODELS].map(({ model }) => model);
    expect(asked).toEqual(chain.slice(0, GEMINI_FREE_MODELS.length + 1));

    asked.length = 0;
    const failing = vi.fn(async ({ model }: { model: unknown }) => {
      asked.push((model as { modelId: string }).modelId);
      throw new Error('quota');
    });
    await expect(createReviewReplyWriter(keys, failing)!(REVIEW, 'Pixel Gaming')).rejects.toThrow('quota');
    expect(asked).toEqual(chain);
  });
});
