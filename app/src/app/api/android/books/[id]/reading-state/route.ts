import { handleReadingState } from "@/lib/books/reading-state-http";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleReadingState(request, (await params).id);
}

export const POST = GET;
