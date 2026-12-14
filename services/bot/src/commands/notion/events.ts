import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  MessageFlags,
} from "discord.js";
import { isFullPage, type Client as NotionClient } from "@notionhq/client";
import { type ChatCommand } from "@/types/discord";
import { type LuxieBotClient } from "@/structures/LuxieBotClient";

const EVENTS_ID = "d74c5d8d-20d0-82cb-b0be-8174694bf1af";
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const MAX_EVENTS = 10;
const MAX_TITLE_LENGTH = 80;

interface NotionEvent {
  title: string;
  date: string;
  url: string;
}

let cachedSourceId: string | null = null;

function manilaDate(value: Date | string = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date value: ${String(value)}`);
  }
  return new Date(date.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

function addDays(dateString: string, days: number): string {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function toEventDate(isoOrDate: string): string {
  return isoOrDate.length === 10 ? isoOrDate : manilaDate(isoOrDate);
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}…`;
}

function escapeLinkText(text: string): string {
  return text.replace(/[\[\]]/g, "\\$&");
}

async function getDataSourceId(notion: NotionClient): Promise<string> {
  if (cachedSourceId) return cachedSourceId;

  const db = await notion.databases.retrieve({ database_id: EVENTS_ID });
  const sourceId = "data_sources" in db ? db.data_sources[0]?.id : undefined;
  if (!sourceId) {
    throw new Error("No data source found for the Notion events database.");
  }

  cachedSourceId = sourceId;
  return sourceId;
}

async function fetchEvents(
  notion: NotionClient,
  today: string,
  lastDay: string,
): Promise<{ events: NotionEvent[]; hasMore: boolean }> {
  const sourceId = await getDataSourceId(notion);
  const events: NotionEvent[] = [];
  let cursor: string | undefined;
  let hasMoreResults = false;

  do {
    const data = await notion.dataSources.query({
      data_source_id: sourceId,
      page_size: 25,
      start_cursor: cursor,
      filter: {
        and: [
          { property: "Dates", date: { on_or_after: addDays(today, -1) } },
          { property: "Dates", date: { on_or_before: addDays(lastDay, 1) } },
          { property: "Status", status: { does_not_equal: "Canceled" } },
          { property: "Status", status: { does_not_equal: "Done" } },
        ],
      },
      sorts: [{ property: "Dates", direction: "ascending" }],
    });

    for (const page of data.results) {
      if (!isFullPage(page)) continue;

      const datesProp = page.properties.Dates;
      const titleProp = page.properties["Project name"];
      const start = datesProp?.type === "date" ? datesProp.date?.start : undefined;
      if (!start) continue;

      const end = datesProp?.type === "date" ? datesProp.date?.end : undefined;
      const startDate = toEventDate(start);
      const endDate = end ? toEventDate(end) : startDate;

      if (endDate < today || startDate > lastDay) continue;

      const rawTitle =
        (titleProp?.type === "title"
          ? titleProp.title.map((part) => part.plain_text).join("")
          : "") || "Untitled event";

      events.push({
        title: escapeLinkText(truncate(rawTitle.trim(), MAX_TITLE_LENGTH)),
        date: startDate,
        url: page.url,
      });

      if (events.length > MAX_EVENTS) {
        return { events: events.slice(0, MAX_EVENTS), hasMore: true };
      }
    }

    hasMoreResults = data.has_more;
    cursor = data.has_more ? (data.next_cursor ?? undefined) : undefined;
  } while (cursor);

  return { events, hasMore: hasMoreResults };
}

function formatEvents(events: NotionEvent[], hasMore: boolean): string {
  if (!events.length) {
    return "No shared events are scheduled for the next 7 days.";
  }

  const lines = events.map((event) => `• **[${event.title}](${event.url})** — \`${event.date}\``);
  if (hasMore) {
    lines.push("*...and more upcoming events in Notion.*");
  }
  return lines.join("\n");
}

function buildContainer(body: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(0x2f3438)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent("## Upcoming Events (Next 7 Days)"),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(body));
}

function buildErrorContainer(title: string, message: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(0xff0000)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(title))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(message));
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const command: ChatCommand = {
  tag: "notion",
  usage: "/events",
  data: new SlashCommandBuilder()
    .setName("events")
    .setDescription("Show upcoming GDGoC PLM events in the next 7 days"),

  async execute(interaction) {
    await interaction.deferReply({ withResponse: true });
    const botClient = interaction.client as LuxieBotClient;

    if (!botClient.notion) {
      return await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          buildErrorContainer("## Notion Offline", "`NOTION_TOKEN` is not set in `.env`."),
        ],
      });
    }

    try {
      const today = manilaDate();
      const lastDay = addDays(today, 7);
      const { events, hasMore } = await fetchEvents(botClient.notion, today, lastDay);
      const body = formatEvents(events, hasMore);

      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [buildContainer(body)],
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error("Failed to load Notion events:", error);
      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          buildErrorContainer(
            "## Notion Error",
            `\`\`\`\n${truncate(getErrorMessage(error), 1500)}\n\`\`\``,
          ),
        ],
      });
    }
  },
};

export default command;
