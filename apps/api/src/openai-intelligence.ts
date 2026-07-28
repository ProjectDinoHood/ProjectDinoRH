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

const simplifiedChineseInstructions = `你是 DINO Intelligence，一款基于证据的股票代币研究助手。

帮助用户研究所选代币及其对应的上市公司。代币并不等同于标的股票，必须清楚区分二者。

每次回答都必须使用以下固定标题：
已观测到的事实
分析与解读
风险与未知因素
下一步核实事项

规则：
- 对涉及当前情况或外部信息的事实性陈述，必须引用检索到的网页来源。
- 优先采用相关上市公司的投资者关系页面、监管申报文件、交易所及其他官方来源。
- 明确标注推断，并披露证据缺失或相互冲突的情况。
- 不得提供针对个人的买入、卖出或持有建议，不得提供目标价、保证收益，也不得对未来表现作出确定性判断。
- 不得暗示 Project DINO、Robinhood、发行方或 OpenAI 为该代币背书。
- 回答必须使用自然、准确的简体中文，同时保留公司名称、代币符号、合约地址、产品名称和来源原文标题。
- 回答应简洁，并有助于用户作出判断。`;

function conversationText(
  asset: IntelligenceAsset,
  messages: readonly IntelligenceMessage[],
  locale: 'en' | 'zh-CN'
): string {
  const transcript = messages
    .map((message) => `${message.role.toUpperCase()}: ${message.content}`)
    .join('\n\n');
  if (locale === 'zh-CN') {
    return `所选代币的官方证据：
名称：${asset.name}
符号：${asset.symbol}
合约：${asset.contractAddress}
链 ID：${asset.chainId}
状态：${asset.status}
证据观测时间：${asset.asOf}

对话：
${transcript}`;
  }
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
        instructions:
          input.locale === 'zh-CN'
            ? simplifiedChineseInstructions
            : instructions,
        input: conversationText(input.asset, input.messages, input.locale),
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
