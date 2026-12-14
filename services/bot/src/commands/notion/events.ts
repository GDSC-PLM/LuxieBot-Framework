import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  MessageFlags,
} from "discord.js";
import { isFullPage, type Client as NotionClient } from "@notionhq/client";
import type { ChatCommand } from "@/types/discord";
import type { LuxieBotClient } from "@/structures/LuxieBotClient";

interface NotionEvent {
  title: string;
  date: string;
  url: string;
}

const DATABASE_ID = "d74c5d8d-20d0-82cb-b0be-8174694bf1af";
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

function manilaDate(value: Date | string = new Date()): string {
  const date = new Date(value);
  return new Date(date.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

function addDays(dateString: string, days: number): string {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function getSharedEvents(notion: NotionClient): Promise<NotionEvent[]> {
  const db = await notion.databases.retrieve({ database_id: DATABASE_ID });
  const sourceId = "data_sources" in db ? db.data_sources[0]?.id : undefined;
  if (!sourceId) {
    throw new Error("No data source found for the Notion events database.");
  }

  const events: NotionEvent[] = [];
  let cursor: string | undefined;

  do {
    const data = await notion.dataSources.query({
      data_source_id: sourceId,
      page_size: 100,
      start_cursor: cursor,
      filter: {
        and: [
          { property: "Share on Discord", checkbox: { equals: true } },
          { property: "Dates", date: { is_not_empty: true } },
        ],
      },
      sorts: [{ property: "Dates", direction: "ascending" }],
    });

    for (const page of data.results) {
      if (!isFullPage(page)) continue;

      const datesProp = page.properties.Dates;
      const statusProp = page.properties.Status;
      const titleProp = page.properties["Project name"];

      const start = datesProp?.type === "date" ? datesProp.date?.start : undefined;
      const status = statusProp?.type === "status" ? statusProp.status?.name : undefined;

      if (!start || status === "Canceled" || status === "Done") continue;

      const title =
        (titleProp?.type === "title"
          ? titleProp.title.map((part) => part.plain_text).join("")
          : "") || "Untitled event";

      events.push({
        title: title.slice(0, 80),
        date: start.length === 10 ? start : manilaDate(start),
        url: page.url,
      });
    }

    cursor = data.has_more ? (data.next_cursor ?? undefined) : undefined;
  } while (cursor);

  return events;
}

function formatEvents(events: NotionEvent[]): string {
  return events
    .slice(0, 10)
    .map((event) => `• **[${event.title}](${event.url})** — \`${event.date}\``)
    .join("\n");
}

const command: ChatCommand = {
  tag: "notion",
  usage: "/events",
  data: new SlashCommandBuilder()
    .setName("events")
    .setDescription("Show upcoming GDGoC PLM events in the next 7 days"),

  async execute(interaction) {
    await interaction.deferReply();
    const botClient = interaction.client as LuxieBotClient;

    if (!botClient.notion) {
      const offline = new ContainerBuilder()
        .setAccentColor(0xff0000)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent("## Notion Events Offline"))
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent("`NOTION_TOKEN` is not configured in `.env`."),
        );

      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [offline],
      });
      return;
    }

    try {
      const today = manilaDate();
      const lastDay = addDays(today, 7);
      const events = (await getSharedEvents(botClient.notion)).filter(
        (event) => event.date >= today && event.date <= lastDay,
      );

      const body = events.length
        ? formatEvents(events)
        : "No shared events are scheduled for the next 7 days.";

      const container = new ContainerBuilder()
        .setAccentColor(0x4285f4)
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent("## 📅 Upcoming Events (Next 7 Days)"),
        )
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(body));

      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [container],
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error("Failed to load Notion events:", error);
      const message = error instanceof Error ? error.message : String(error);
      const errContainer = new ContainerBuilder()
        .setAccentColor(0xff0000)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent("## Notion Error"))
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            `Sorry, I couldn't load events right now.\n\`\`\`${message}\`\`\``,
          ),
        );

      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [errContainer],
      });
    }
  },
};

export default command;
