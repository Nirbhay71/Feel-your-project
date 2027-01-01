// Keep the agent URL inert in production without bundling the source reader.
export function GET() {
  return Response.json({ error: 'Not found' }, { status: 404 });
}

export const POST = GET;
