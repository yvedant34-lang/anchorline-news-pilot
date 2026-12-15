export interface RawNews {
  source_id: string;
  external_id: string;
  symbol: string;
  headline: string;
  summary: string | null;
  content: string | null;
  url: string;
  published_at: string;
  form_type?: string | null;
  items?: string | null;
}
