import type { Queryable } from '../pool';

type DbDate = Date | string | null;

type LinkRow = {
  id: number;
  url: string;
  canonical_url: string;
  final_url: string | null;
  domain: string;
  adapter: string;
  status: string;
  title: string | null;
  author: string | null;
  published_at: DbDate;
  raw_html: string | null;
  normalized_markdown: string | null;
  readable_text: string | null;
  raw_payload: unknown;
  http_status: number | null;
  content_type: string | null;
  first_seen_at: DbDate;
  captured_at: DbDate;
  slack_team_id: string;
  slack_channel_id: string;
  slack_channel_name: string | null;
  slack_user_id: string | null;
  slack_message_ts: string;
  slack_permalink: string | null;
  error_code: string | null;
  error_message: string | null;
  created_at: DbDate;
  updated_at: DbDate;
};

export type LinkRecord = {
  id: number;
  url: string;
  canonicalUrl: string;
  finalUrl: string | null;
  domain: string;
  adapter: string;
  status: string;
  title: string | null;
  author: string | null;
  publishedAt: Date | null;
  rawHtml: string | null;
  normalizedMarkdown: string | null;
  readableText: string | null;
  rawPayload: unknown;
  httpStatus: number | null;
  contentType: string | null;
  firstSeenAt: Date | null;
  capturedAt: Date | null;
  slackTeamId: string;
  slackChannelId: string;
  slackChannelName: string | null;
  slackUserId: string | null;
  slackMessageTs: string;
  slackPermalink: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
};

export type InsertPendingLinkInput = {
  url: string;
  canonicalUrl: string;
  domain: string;
  adapter: string;
  slackTeamId: string;
  slackChannelId: string;
  slackChannelName?: string | null;
  slackUserId?: string | null;
  slackMessageTs: string;
  slackPermalink?: string | null;
};

export type MarkLinkCapturedInput = {
  adapter: string;
  finalUrl?: string | null;
  title?: string | null;
  author?: string | null;
  publishedAt?: Date | null;
  rawHtml?: string | null;
  normalizedMarkdown?: string | null;
  readableText?: string | null;
  rawPayload?: unknown;
  httpStatus?: number | null;
  contentType?: string | null;
  capturedAt?: Date;
};

export type MarkLinkFailedInput = {
  errorCode?: string | null;
  errorMessage?: string | null;
};

function toDate(value: DbDate): Date | null {
  if (value === null) {
    return null;
  }

  return value instanceof Date ? value : new Date(value);
}

function mapLinkRow(row: LinkRow): LinkRecord {
  return {
    id: row.id,
    url: row.url,
    canonicalUrl: row.canonical_url,
    finalUrl: row.final_url,
    domain: row.domain,
    adapter: row.adapter,
    status: row.status,
    title: row.title,
    author: row.author,
    publishedAt: toDate(row.published_at),
    rawHtml: row.raw_html,
    normalizedMarkdown: row.normalized_markdown,
    readableText: row.readable_text,
    rawPayload: row.raw_payload,
    httpStatus: row.http_status,
    contentType: row.content_type,
    firstSeenAt: toDate(row.first_seen_at),
    capturedAt: toDate(row.captured_at),
    slackTeamId: row.slack_team_id,
    slackChannelId: row.slack_channel_id,
    slackChannelName: row.slack_channel_name,
    slackUserId: row.slack_user_id,
    slackMessageTs: row.slack_message_ts,
    slackPermalink: row.slack_permalink,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

function requireRow<T>(row: T | undefined, message: string): T {
  if (row === undefined) {
    throw new Error(message);
  }

  return row;
}

export function createLinksRepository(db: Queryable) {
  return {
    async insertPendingLink(input: InsertPendingLinkInput): Promise<LinkRecord> {
      const result = await db.query<LinkRow>(
        `
          insert into sl_links (
            url,
            canonical_url,
            domain,
            adapter,
            status,
            slack_team_id,
            slack_channel_id,
            slack_channel_name,
            slack_user_id,
            slack_message_ts,
            slack_permalink
          )
          values ($1, $2, $3, $4, 'pending', $5, $6, $7, $8, $9, $10)
          on conflict (canonical_url) do update
          set canonical_url = excluded.canonical_url
          returning *
        `,
        [
          input.url,
          input.canonicalUrl,
          input.domain,
          input.adapter,
          input.slackTeamId,
          input.slackChannelId,
          input.slackChannelName ?? null,
          input.slackUserId ?? null,
          input.slackMessageTs,
          input.slackPermalink ?? null,
        ],
      );

      return mapLinkRow(requireRow(result.rows[0], 'failed to insert pending link'));
    },

    async findLinkByCanonicalUrl(canonicalUrl: string): Promise<LinkRecord | null> {
      const result = await db.query<LinkRow>(
        `
          select *
          from sl_links
          where canonical_url = $1
          limit 1
        `,
        [canonicalUrl],
      );

      return result.rows[0] ? mapLinkRow(result.rows[0]) : null;
    },

    async markLinkCaptured(linkId: number, input: MarkLinkCapturedInput): Promise<LinkRecord> {
      const capturedAt = input.capturedAt ?? new Date();
      const result = await db.query<LinkRow>(
        `
          update sl_links
          set
            status = 'captured',
            adapter = $2,
            final_url = $3,
            title = $4,
            author = $5,
            published_at = $6,
            raw_html = $7,
            normalized_markdown = $8,
            readable_text = $9,
            raw_payload = $10,
            http_status = $11,
            content_type = $12,
            captured_at = $13,
            error_code = null,
            error_message = null,
            updated_at = now()
          where id = $1
          returning *
        `,
        [
          linkId,
          input.adapter,
          input.finalUrl ?? null,
          input.title ?? null,
          input.author ?? null,
          input.publishedAt ?? null,
          input.rawHtml ?? null,
          input.normalizedMarkdown ?? null,
          input.readableText ?? null,
          input.rawPayload ?? null,
          input.httpStatus ?? null,
          input.contentType ?? null,
          capturedAt,
        ],
      );

      return mapLinkRow(requireRow(result.rows[0], `link ${linkId} not found`));
    },

    async markLinkFailed(linkId: number, input: MarkLinkFailedInput): Promise<LinkRecord> {
      const result = await db.query<LinkRow>(
        `
          update sl_links
          set
            status = 'failed',
            error_code = $2,
            error_message = $3,
            updated_at = now()
          where id = $1
          returning *
        `,
        [linkId, input.errorCode ?? null, input.errorMessage ?? null],
      );

      return mapLinkRow(requireRow(result.rows[0], `link ${linkId} not found`));
    },

    async listRetryableFailedLinks(limit: number): Promise<LinkRecord[]> {
      const result = await db.query<LinkRow>(
        `
          select *
          from sl_links
          where status = 'failed'
          order by updated_at asc, id asc
          limit $1
        `,
        [limit],
      );

      return result.rows.map(mapLinkRow);
    },
  };
}
