// app/api/chat/route.ts
import { mastra } from '@/mastra';
import { NextRequest, NextResponse } from 'next/server';
import { trace } from '@opentelemetry/api';

export async function POST(request: NextRequest) {
  const tracer = trace.getTracer('api/chat');

  return tracer.startActiveSpan('chat.handler', async (span) => {
    try {
      const { message } = await request.json();

      span.setAttributes({
        'chat.message.length': message.length,
        'chat.user': 'anonymous',
      });

      const spanContext = span.spanContext();

      // Mastraエージェント実行（自動計装される）
      const agent = mastra.getAgent('assistant');
      const response = await agent.generate(message, {
       tracingOptions: {
          traceId: spanContext.traceId,
          parentSpanId: spanContext.spanId,
        },
      });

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
