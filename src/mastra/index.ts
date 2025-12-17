// mastra/index.ts
import { ArizeExporter } from '@mastra/arize'
import { Mastra, Agent } from '@mastra/core';
import { OtelExporter } from '@mastra/otel-exporter';
import { openai } from '@ai-sdk/openai';

// エージェントを作成
const assistant = new Agent({
  name: 'Assistant',
  instructions: 'You are a helpful AI assistant.',
  model: openai('gpt-4o-mini'),
});

export const mastra = new Mastra({
  // エージェント定義
  agents: {
    assistant,
  },

  // ツール定義
  tools: {
    getCurrentTime: {
      description: 'Get the current time',
      parameters: {},
      execute: async () => {
        return { time: new Date().toISOString() };
      },
    },
  },
  observability: {
    configs: {
      arize: {
        serviceName: "next-mastra-otel",
        exporters: [
          new ArizeExporter({
            endpoint: `${process.env.PHOENIX_EXPORTER_ENDPOINT}/v1/traces`,
            projectName: 'next-mastra-arize',
          }),
          new OtelExporter({
            provider: {
              custom: {
                endpoint: `${process.env.OTEL_EXPORTER_OTLP_ENDPOINT}/v1/traces`,
                protocol: 'http/protobuf',
              },
            },
            genAiConventions: {
              includeContentAttributes: true, // Default: false
            },
          }),
        ],
      },
    },
  },
});
