import type { Queryable } from '../pool';

type DbDate = Date | string | null;

type AttemptRow = {
  id: number;
  link_id: number | null;
  url: string;
  canonical_url: string | null;
  adapter: string;
  attempt_number: number;
  status: string;
  http_status: number | null;
  error_code: string | null;
  error_message: string | null;
  request_metadata: unknown;
  response_metadata: unknown;
  started_at: DbDate;
  finished_at: DbDate;
  created_at: DbDate;
};

export type CaptureAttemptRecord = {
  id: number;
  linkId: number | null;
  url: string;
  canonicalUrl: string | null;
  adapter: string;
  attemptNumber: number;
  status: string;
  httpStatus: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  requestMetadata: unknown;
  responseMetadata: unknown;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date | null;
};

export type CreateCaptureAttemptInput = {
  linkId?: number | null;
  url: string;
  canonicalUrl?: string | null;
  adapter: string;
  attemptNumber: number;
  status: string;
  requestMetadata?: unknown;
  responseMetadata?: unknown;
  startedAt: Date;
};

export type FinishCaptureAttemptInput = {
  status: string;
  httpStatus?: number | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  responseMetadata?: unknown;
  finishedAt: Date;
};

function toDate(value: DbDate): Date | null {
  if (value === null) {
    return null;
  }

  return value instanceof Date ? value : new Date(value);
}

function mapAttemptRow(row: AttemptRow): CaptureAttemptRecord {
  return {
    id: row.id,
    linkId: row.link_id,
    url: row.url,
    canonicalUrl: row.canonical_url,
    adapter: row.adapter,
    attemptNumber: row.attempt_number,
    status: row.status,
    httpStatus: row.http_status,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    requestMetadata: row.request_metadata,
    responseMetadata: row.response_metadata,
    startedAt: toDate(row.started_at),
    finishedAt: toDate(row.finished_at),
    createdAt: toDate(row.created_at),
  };
}

function requireRow<T>(row: T | undefined, message: string): T {
  if (row === undefined) {
    throw new Error(message);
  }

  return row;
}

export function createAttemptsRepository(db: Queryable) {
  return {
    async createCaptureAttempt(input: CreateCaptureAttemptInput): Promise<CaptureAttemptRecord> {
      const result = await db.query<AttemptRow>(
        `
          insert into sl_capture_attempts (
            link_id,
            url,
            canonical_url,
            adapter,
            attempt_number,
            status,
            request_metadata,
            response_metadata,
            started_at
          )
          values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          returning *
        `,
        [
          input.linkId ?? null,
          input.url,
          input.canonicalUrl ?? null,
          input.adapter,
          input.attemptNumber,
          input.status,
          input.requestMetadata ?? {},
          input.responseMetadata ?? {},
          input.startedAt,
        ],
      );

      return mapAttemptRow(requireRow(result.rows[0], 'failed to create capture attempt'));
    },

    async finishCaptureAttempt(
      attemptId: number,
      input: FinishCaptureAttemptInput,
    ): Promise<CaptureAttemptRecord> {
      const result = await db.query<AttemptRow>(
        `
          update sl_capture_attempts
          set
            status = $2,
            http_status = $3,
            error_code = $4,
            error_message = $5,
            response_metadata = $6,
            finished_at = $7
          where id = $1
          returning *
        `,
        [
          attemptId,
          input.status,
          input.httpStatus ?? null,
          input.errorCode ?? null,
          input.errorMessage ?? null,
          input.responseMetadata ?? {},
          input.finishedAt,
        ],
      );

      return mapAttemptRow(requireRow(result.rows[0], `attempt ${attemptId} not found`));
    },
  };
}
