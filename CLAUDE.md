---
id: Next.js + Mastra + Bun でOpenTelemetry計装基盤を構築する
aliases: []
tags:
  - observability
  - open-telemetry
  - next-js
  - mastra
  - bun
  - tutorial
---

# Next.js + Mastra + Bun でOpenTelemetry計装基盤を構築する

[[OpenTelemetry]]を使って、Next.js + [[Mastra]]のAIアプリケーションをBunランタイムで構築し、完全に計装する実践的なチュートリアル。

## 前提条件

- Bun 1.0以上がインストール済み
- Node.js v20以上（開発ツール用）
- OpenTelemetry Collectorの基本理解
- 任意のオブザーバビリティバックエンド（Datadog、SigNoz、Grafanaなど）

## アーキテクチャ概要

モノリス構成では[[サイドカー]]パターンで[[OpenTelemetry Collector]]を配置し、そこにテレメトリーを送る形がシンプル。マイクロサービスが増える場合は[[ゲートウェイモデル]]への移行を検討する。

```
┌─────────────────────────────────────┐
│  Next.js App (Bun Runtime)          │
│  ├─ API Routes (instrumented)       │
│  ├─ Mastra Agents (instrumented)    │
│  └─ Server Components               │
└──────────────┬──────────────────────┘
               │ OTLP
               ▼
┌─────────────────────────────────────┐
│  OpenTelemetry Collector (Sidecar)  │
│  ├─ Receivers (OTLP)                │
│  ├─ Processors                      │
│  └─ Exporters (Datadog, etc)        │
└─────────────────────────────────────┘
```

## ステップ1: プロジェクトセットアップ

### 1.1 Next.jsプロジェクト作成

```bash
# Bunを使ってNext.jsプロジェクトを作成
bunx create-next-app@latest my-ai-app

# プロジェクトディレクトリに移動
cd my-ai-app

# 以降はBunをパッケージマネージャーとして使用
# package.json の packageManager フィールドを確認
```

インタラクティブプロンプトで以下を選択：
- TypeScript: Yes
- ESLint: Yes
- Tailwind CSS: お好みで
- `src/` directory: Yes
- App Router: Yes
- import alias: デフォルト (`@/*`)

### 1.2 Mastraのインストール

```bash
# Mastraコアパッケージ
bun add @mastra/core zod

# OpenTelemetry関連
bun add @mastra/otel-exporter

# 開発依存関係
bun add -d mastra typescript @types/node
```

### 1.3 OpenTelemetry SDKのインストール

```bash
# Next.js用のOpenTelemetry
bun add @vercel/otel @opentelemetry/api

# OTLPエクスポーター（HTTP）
bun add @opentelemetry/exporter-trace-otlp-http

# GenAI計装（オプション）
bun add @opentelemetry/instrumentation
```

## ステップ2: TypeScript設定

### 2.1 tsconfig.json

```json
{
  "compilerOptions": {
    "lib": ["dom", "dom.iterable", "esnext"],
    "allowJs": true,
    "skipLibCheck": true,
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "module": "esnext",
    "moduleResolution": "bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "preserve",
    "incremental": true,
    "plugins": [
      {
        "name": "next"
      }
    ],
    "paths": {
      "@/*": ["./src/*"]
    },
    "types": ["bun-types"]
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

## ステップ3: OpenTelemetry計装設定

### 3.1 instrumentation.ts

Next.jsのInstrumentation APIを使用します（Next.js 15で安定版）。

```typescript
// src/instrumentation.ts
export async function register() {
  // Edge Runtimeでは実行しない
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerOTel } = await import('@vercel/otel');

    registerOTel({
      serviceName: 'my-ai-app',
      attributes: {
        'deployment.environment': process.env.NODE_ENV,
      },
    });
  }
}
```

### 3.2 カスタム計装（詳細制御）

より細かい制御が必要な場合：

```typescript
// src/instrumentation.ts
import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { Resource } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const sdk = new NodeSDK({
      resource: new Resource({
        [ATTR_SERVICE_NAME]: 'my-ai-app',
      }),
      spanProcessors: [
        new BatchSpanProcessor(
          new OTLPTraceExporter({
            url: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4318/v1/traces',
            headers: {},
          })
        ),
      ],
    });

    sdk.start();

    // グレースフルシャットダウン
    process.on('SIGTERM', () => {
      sdk.shutdown()
        .then(() => console.log('Tracing terminated'))
        .catch((error) => console.log('Error terminating tracing', error))
        .finally(() => process.exit(0));
    });
  }
}
```

### 3.3 Next.js設定

```typescript
// next.config.ts
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Instrumentation APIを有効化（Next.js 15では不要）
  experimental: {
    instrumentationHook: true, // Next.js 14以前のみ
  },
};

export default nextConfig;
```

## ステップ4: Mastra設定

### 4.1 Mastraインスタンス作成

```typescript
// src/mastra/index.ts
import { Mastra } from '@mastra/core';
import { OpenTelemetryExporter } from '@mastra/otel-exporter';
import { OpenAI } from '@mastra/openai';

export const mastra = new Mastra({
  // AIトレーシング設定
  tracing: {
    exporters: [
      new OpenTelemetryExporter({
        endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4318/v1/traces',
        serviceName: 'my-ai-app-mastra',
      }),
    ],
  },

  // エージェント定義
  agents: {
    assistant: {
      name: 'Assistant',
      instructions: 'You are a helpful AI assistant.',
      model: {
        provider: 'OPEN_AI',
        name: 'gpt-4',
        toolChoice: 'auto',
      },
    },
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
});
```

### 4.2 環境変数設定

```bash
# .env.local
OPENAI_API_KEY=your_openai_api_key

# OpenTelemetry設定
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318/v1/traces
OTEL_SERVICE_NAME=my-ai-app
NODE_ENV=development

# GenAIメッセージキャプチャ（オプション）
OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=true
```

## ステップ5: APIルート実装

### 5.1 Mastraエージェント呼び出しAPI

```typescript
// src/app/api/chat/route.ts
import { mastra } from '@/mastra';
import { NextRequest, NextResponse } from 'next/server';
import { trace } from '@opentelemetry/api';

export async function POST(request: NextRequest) {
  const tracer = trace.getTracer('my-ai-app');

  return tracer.startActiveSpan('chat.handler', async (span) => {
    try {
      const { message } = await request.json();

      span.setAttributes({
        'chat.message.length': message.length,
        'chat.user': 'anonymous',
      });

      // Mastraエージェント実行（自動計装される）
      const agent = mastra.getAgent('assistant');
      const response = await agent.generate(message);

      span.setAttributes({
        'chat.response.length': response.text.length,
      });

      return NextResponse.json({
        response: response.text
      });
    } catch (error) {
      span.recordException(error as Error);
      span.setStatus({ code: 2 }); // ERROR

      return NextResponse.json(
        { error: 'Failed to process chat' },
        { status: 500 }
      );
    } finally {
      span.end();
    }
  });
}
```

### 5.2 カスタムスパン追加

```typescript
// src/app/api/workflow/route.ts
import { trace, context } from '@opentelemetry/api';
import { mastra } from '@/mastra';

export async function POST(request: Request) {
  const tracer = trace.getTracer('my-ai-app');

  return tracer.startActiveSpan('workflow.execute', async (workflowSpan) => {
    try {
      const { task } = await request.json();

      // データ取得スパン
      const data = await tracer.startActiveSpan('workflow.fetch-data', async (fetchSpan) => {
        fetchSpan.setAttribute('task.id', task.id);
        const result = await fetchDataFromDB(task.id);
        fetchSpan.end();
        return result;
      });

      // AI処理スパン（Mastraが自動計装）
      const agent = mastra.getAgent('assistant');
      const aiResult = await agent.generate(`Process this task: ${data}`);

      // 結果保存スパン
      await tracer.startActiveSpan('workflow.save-result', async (saveSpan) => {
        await saveResultToDB(aiResult);
        saveSpan.end();
      });

      workflowSpan.setStatus({ code: 1 }); // OK

      return Response.json({ success: true });
    } catch (error) {
      workflowSpan.recordException(error as Error);
      workflowSpan.setStatus({ code: 2 }); // ERROR
      throw error;
    } finally {
      workflowSpan.end();
    }
  });
}

async function fetchDataFromDB(id: string) {
  // DB処理
  return { id, content: 'sample data' };
}

async function saveResultToDB(result: any) {
  // DB処理
}
```

## ステップ6: OpenTelemetry Collector設定

### 6.1 Collector設定ファイル

```yaml
# otel-collector-config.yaml
receivers:
  otlp:
    protocols:
      http:
        endpoint: 0.0.0.0:4318
      grpc:
        endpoint: 0.0.0.0:4317

processors:
  batch:
    timeout: 1s
    send_batch_size: 1024

  attributes:
    actions:
      - key: deployment.environment
        value: development
        action: upsert

exporters:
  # コンソール出力（デバッグ用）
  logging:
    loglevel: debug

  # Datadog
  datadog:
    api:
      key: ${DATADOG_API_KEY}
      site: datadoghq.com

  # または他のバックエンド（例: SigNoz）
  otlp:
    endpoint: "your-backend-endpoint:4317"
    tls:
      insecure: false

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [batch, attributes]
      exporters: [logging, datadog]
```

### 6.2 Docker Compose設定

```yaml
# docker-compose.yaml
version: '3.8'

services:
  otel-collector:
    image: otel/opentelemetry-collector-contrib:latest
    command: ["--config=/etc/otel-collector-config.yaml"]
    volumes:
      - ./otel-collector-config.yaml:/etc/otel-collector-config.yaml
    ports:
      - "4317:4317"   # OTLP gRPC
      - "4318:4318"   # OTLP HTTP
      - "8888:8888"   # Prometheus metrics
      - "13133:13133" # health check
    environment:
      - DATADOG_API_KEY=${DATADOG_API_KEY}
```

## ステップ7: アプリケーション実行

### 7.1 Collectorの起動

```bash
# Docker Composeで起動
docker-compose up -d

# ヘルスチェック
curl http://localhost:13133/
```

### 7.2 開発サーバー起動

```bash
# Bunで開発サーバーを起動
bun run dev
```

### 7.3 動作確認

```bash
# チャットAPIをテスト
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "Hello, AI!"}'
```

## ステップ8: トレース確認

### 8.1 期待されるスパン構造

```
my-ai-app.chat.handler (ROOT)
├─ mastra.agent.generate
│  ├─ gen_ai.client.operation (OpenTelemetry GenAI)
│  │  └─ Event: gen_ai.client.inference.operation.details
│  └─ gen_ai.tool.execute (ツール使用時)
└─ HTTP Response
```

### 8.2 重要な属性

**Next.jsスパン:**
- `http.method`
- `http.route`
- `http.status_code`

**Mastraスパン ([[OpenTelemetry GenAI Conventions]]):**
- `gen_ai.operation.name` (例: "chat")
- `gen_ai.provider.name` (例: "openai")
- `gen_ai.request.model` (例: "gpt-4")
- `gen_ai.usage.input_tokens`
- `gen_ai.usage.output_tokens`

## トラブルシューティング

### 問題1: トレースが送信されない

**確認項目:**
```bash
# Collectorが起動しているか
docker-compose ps

# エンドポイント設定確認
echo $OTEL_EXPORTER_OTLP_ENDPOINT

# Collectorログ確認
docker-compose logs otel-collector
```

**解決策:**
- `instrumentation.ts`が正しく読み込まれているか確認
- Next.js 14以前は`instrumentationHook`を有効化
- Bunでの実行時は`NODE_RUNTIME`環境変数を確認

### 問題2: Bunランタイムで動作しない

Bunは現時点でNode.js互換性が高いですが、一部のネイティブモジュールで問題が発生する場合があります。

**回避策:**
```bash
# Node.jsで実行（比較用）
node --import ./instrumentation.ts node_modules/.bin/next dev

# または package.json で明示
{
  "scripts": {
    "dev": "NODE_OPTIONS='--import ./src/instrumentation.ts' next dev",
    "dev:bun": "bun --bun run next dev"
  }
}
```

### 問題3: GenAIメッセージが記録されない

デフォルトではプライバシー保護のため記録されません。

```bash
# 環境変数で有効化
OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=true
```

### 問題4: Mastraトレースが表示されない

```typescript
// Mastra設定を確認
export const mastra = new Mastra({
  tracing: {
    exporters: [
      new OpenTelemetryExporter({
        endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
        serviceName: 'my-ai-app-mastra', // サービス名を設定
      }),
    ],
  },
});
```

## 本番環境への展開

### セキュリティ考慮事項

```yaml
# otel-collector-config.yaml (本番用)
processors:
  # PII削除
  redaction:
    allow_all_keys: false
    allowed_keys:
      - http.method
      - http.status_code
    blocked_values:
      - "email=*"
      - "password=*"

  # サンプリング
  probabilistic_sampler:
    sampling_percentage: 10.0
```

### パフォーマンス最適化

```typescript
// src/instrumentation.ts
spanProcessors: [
  new BatchSpanProcessor(exporter, {
    maxQueueSize: 2048,
    maxExportBatchSize: 512,
    scheduledDelayMillis: 5000,
  }),
],
```

## 次のステップ

1. **メトリクス追加**: [[OpenTelemetry]]メトリクスでレイテンシやトークン使用量を追跡
2. **ログ統合**: [[OpenTelemetry EventとLogの違い|OpenTelemetry Logs]]との統合
3. **カスタムスパン**: ビジネスロジックに特化したスパン追加
4. **アラート設定**: バックエンドでSLO/SLIベースのアラート
5. **マルチサービス化**: [[ゲートウェイモデル]]への移行検討

## 関連リソース

- [[OpenTelemetry]]
- [[OpenTelemetry GenAI Conventions]]
- [[OpenTelemetry Collector]]
- [[OpenTelemetry EventとLogの違い]]
- [[Go言語でのOpenTelemetry Event実装]]
- [[LLMオブザーバビリティのセマンティック規約]]

## 参考リンク

- [Next.js OpenTelemetry Guide](https://nextjs.org/docs/app/guides/open-telemetry)
- [Mastra OpenTelemetry Exporter](https://mastra.ai/docs/observability/ai-tracing/exporters/otel)
- [OpenTelemetry GenAI Semantic Conventions](https://opentelemetry.io/docs/specs/semconv/gen-ai/)
- [Vercel OTEL Package](https://vercel.com/docs/otel)
