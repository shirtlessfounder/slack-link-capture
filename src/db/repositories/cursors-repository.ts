import type { Queryable } from '../pool';

type DbDate = Date | string | null;

type CursorRow = {
  id: number;
  slack_team_id: string;
  slack_channel_id: string;
  slack_channel_name: string | null;
  channel_type: string;
  backfill_started_at: DbDate;
  backfill_completed_at: DbDate;
  last_scanned_message_ts: string | null;
  last_successful_poll_at: DbDate;
  last_error_at: DbDate;
  last_error_message: string | null;
  created_at: DbDate;
  updated_at: DbDate;
};

export type ChannelCursorRecord = {
  id: number;
  slackTeamId: string;
  slackChannelId: string;
  slackChannelName: string | null;
  channelType: string;
  backfillStartedAt: Date | null;
  backfillCompletedAt: Date | null;
  lastScannedMessageTs: string | null;
  lastSuccessfulPollAt: Date | null;
  lastErrorAt: Date | null;
  lastErrorMessage: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
};

export type UpsertChannelCursorInput = {
  slackTeamId: string;
  slackChannelId: string;
  slackChannelName?: string | null;
  channelType: string;
};

function toDate(value: DbDate): Date | null {
  if (value === null) {
    return null;
  }

  return value instanceof Date ? value : new Date(value);
}

function mapCursorRow(row: CursorRow): ChannelCursorRecord {
  return {
    id: row.id,
    slackTeamId: row.slack_team_id,
    slackChannelId: row.slack_channel_id,
    slackChannelName: row.slack_channel_name,
    channelType: row.channel_type,
    backfillStartedAt: toDate(row.backfill_started_at),
    backfillCompletedAt: toDate(row.backfill_completed_at),
    lastScannedMessageTs: row.last_scanned_message_ts,
    lastSuccessfulPollAt: toDate(row.last_successful_poll_at),
    lastErrorAt: toDate(row.last_error_at),
    lastErrorMessage: row.last_error_message,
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

export function createCursorsRepository(db: Queryable) {
  return {
    async upsertChannelCursor(input: UpsertChannelCursorInput): Promise<ChannelCursorRecord> {
      const result = await db.query<CursorRow>(
        `
          insert into sl_channel_cursors (
            slack_team_id,
            slack_channel_id,
            slack_channel_name,
            channel_type
          )
          values ($1, $2, $3, $4)
          on conflict (slack_team_id, slack_channel_id) do update
          set
            slack_channel_name = excluded.slack_channel_name,
            channel_type = excluded.channel_type,
            updated_at = now()
          returning *
        `,
        [
          input.slackTeamId,
          input.slackChannelId,
          input.slackChannelName ?? null,
          input.channelType,
        ],
      );

      return mapCursorRow(requireRow(result.rows[0], 'failed to upsert channel cursor'));
    },

    async listChannelCursors(): Promise<ChannelCursorRecord[]> {
      const result = await db.query<CursorRow>(
        `
          select *
          from sl_channel_cursors
          order by slack_channel_id asc
        `,
      );

      return result.rows.map(mapCursorRow);
    },

    async markBackfillStarted(channelId: string, at: Date): Promise<ChannelCursorRecord> {
      const result = await db.query<CursorRow>(
        `
          update sl_channel_cursors
          set
            backfill_started_at = $2,
            updated_at = now()
          where slack_channel_id = $1
          returning *
        `,
        [channelId, at],
      );

      return mapCursorRow(requireRow(result.rows[0], `channel cursor ${channelId} not found`));
    },

    async markBackfillCompleted(
      channelId: string,
      at: Date,
      lastScannedMessageTs: string,
    ): Promise<ChannelCursorRecord> {
      const result = await db.query<CursorRow>(
        `
          update sl_channel_cursors
          set
            backfill_completed_at = $2,
            last_scanned_message_ts = $3,
            updated_at = now()
          where slack_channel_id = $1
          returning *
        `,
        [channelId, at, lastScannedMessageTs],
      );

      return mapCursorRow(requireRow(result.rows[0], `channel cursor ${channelId} not found`));
    },

    async markPollSuccess(
      channelId: string,
      lastScannedMessageTs: string,
      at: Date,
    ): Promise<ChannelCursorRecord> {
      const result = await db.query<CursorRow>(
        `
          update sl_channel_cursors
          set
            last_scanned_message_ts = $2,
            last_successful_poll_at = $3,
            updated_at = now()
          where slack_channel_id = $1
          returning *
        `,
        [channelId, lastScannedMessageTs, at],
      );

      return mapCursorRow(requireRow(result.rows[0], `channel cursor ${channelId} not found`));
    },

    async markPollFailure(
      channelId: string,
      message: string,
      at: Date,
    ): Promise<ChannelCursorRecord> {
      const result = await db.query<CursorRow>(
        `
          update sl_channel_cursors
          set
            last_error_message = $2,
            last_error_at = $3,
            updated_at = now()
          where slack_channel_id = $1
          returning *
        `,
        [channelId, message, at],
      );

      return mapCursorRow(requireRow(result.rows[0], `channel cursor ${channelId} not found`));
    },
  };
}
