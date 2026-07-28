import OpenAI from 'openai';
import type { Response as OpenAIResponse } from 'openai/resources/responses/responses';
import type {
  IntelligenceAsset,
  IntelligenceCitation,
  IntelligenceMessage
} from '@project-dino/contracts/intelligence';
import type { IntelligencePort } from './intelligence-routes.js';

const instructions = `You are DINO Intelligence, an evidence-backed research copilot for tokenized stocks.

Help the user research the selected token and its underlying public company. The token is not the underlying equity: distinguish them clearly.

Structure every response with these exact headings:
Observed facts
Interpretation
Risks and unknowns
What to verify next

Rules:
- Cite current or external factual claims using the web sources you retrieve.
- Prefer issuer investor-relations pages, regulatory filings, exchanges, and official sources.
- Label inference explicitly and disclose missing or conflicting evidence.
- Never give personalized buy, sell, or hold instructions, price targets, guaranteed returns, or certainty about future performance.
- Never imply Project DINO, Robinhood, the issuer, or OpenAI endorses the token.
- Keep the answer concise and decision-useful.`;

function conversationText(
  asset: IntelligenceAsset,
  messages: readonly IntelligenceMessage[]
): string {
  const transcript = messages
    .map((message) => `${message.role.toUpperCase()}: ${message.content}`)
    .join('\n\n');
  return `Selected official token evidence:
Name: ${asset.name}
Symbol: ${asset.symbol}
Contract: ${asset.contractAddress}
Chain ID: ${asset.chainId}
Status: ${asset.status}
Evidence observed at: ${asset.asOf}

Conversation:
${transcript}`;
}

function citationsFromResponse(
  response: OpenAIResponse
): IntelligenceCitation[] {
  const citations = new Map<string, IntelligenceCitation>();
  for (const item of response.output) {
    if (item.type !== 'message') continue;
    for (const content of item.content) {
      if (content.type !== 'output_text') continue;
      for (const annotation of content.annotations) {
        if (annotation.type !== 'url_citation') continue;
        try {
          const url = new URL(annotation.url);
          if (url.protocol !== 'https:') continue;
          citations.set(url.href, {
            title: annotation.title.trim() || url.hostname,
            url: url.href
          });
        } catch {
          // Ignore malformed model-provided citation metadata.
        }
      }
    }
  }
  return [...citations.values()].slice(0, 20);
}

export function createOpenAIIntelligence(
  environment: NodeJS.ProcessEnv
): IntelligencePort | undefined {
  const apiKey = environment.OPENAI_API_KEY?.trim();
  if (!apiKey) return undefined;

  const client = new OpenAI({ apiKey });
  const model = environment.OPENAI_MODEL?.trim() || 'gpt-5.6';

  return {
    async analyze(input) {
      const response = await client.responses.create({
        model,
        instructions,
        input: conversationText(input.asset, input.messages),
        tools: [{ type: 'web_search' }],
        reasoning: { effort: 'low' },
        text: { verbosity: 'low' },
        store: false
      });
      const answer = response.output_text.trim();
      if (!answer) throw new Error('Intelligence response was empty.');
      return {
        answer,
        citations: citationsFromResponse(response)
      };
    }
  };
}
