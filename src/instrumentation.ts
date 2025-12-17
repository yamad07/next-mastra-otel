// instrumentation.ts
export async function register() {
  const { registerOTel } = await import('@vercel/otel');

  registerOTel({
    serviceName: 'next-mastra-otel',
    attributes: {
      'deployment.environment': process.env.NODE_ENV,
    },
  });
}
