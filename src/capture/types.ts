export type CaptureAdapterName = 'generic' | 'github' | 'pdf' | 'substack' | 'x';

export interface CaptureMedia {
  url: string;
  contentType: string | null;
}

export interface CaptureResult {
  adapter: string;
  finalUrl: string;
  httpStatus: number | null;
  contentType: string | null;
  title: string | null;
  author: string | null;
  publishedAt: Date | null;
  rawHtml: string | null;
  normalizedMarkdown: string | null;
  readableText: string | null;
  rawPayload: Record<string, unknown> | null;
  media: CaptureMedia[];
}
