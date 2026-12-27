import { handleReadingState } from "@/lib/books/reading-state-http";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleReadingState(request, (await params).id, true);
}

export const POST = GET;
