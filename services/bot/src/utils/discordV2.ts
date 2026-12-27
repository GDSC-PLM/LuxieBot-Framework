import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  TextDisplayBuilder,
  type ChatInputCommandInteraction,
  type Message,
  type MessageComponentInteraction,
  type MessageMentionOptions,
} from "discord.js";
import type { LuxieBotClient } from "@/structures/LuxieBotClient";
import { getErrorMessage, truncate } from "./format";

export const ACCENT_COLOR = 0xfbec5d;
export const REMINDER_COLOR = 0xfbbc04;
export const SUCCESS_COLOR = 0x34a853;
export const ERROR_COLOR = 0xff0000;

export const NO_MENTIONS: MessageMentionOptions = { parse: [] };

const DEFAULT_COLLECTOR_TIMEOUT_MS = 120_000;

export function v2Payload(container: ContainerBuilder) {
  return {
    flags: MessageFlags.IsComponentsV2 as const,
    components: [container],
    allowedMentions: NO_MENTIONS,
  };
}

export function v2Update(container: ContainerBuilder) {
  return {
    components: [container],
    allowedMentions: NO_MENTIONS,
  };
}

export function buildInfoContainer(
  title: string,
  body: string,
  accentColor = ACCENT_COLOR,
): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(accentColor)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(title))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(body));
}

export function buildErrorContainer(title: string, message: string): ContainerBuilder {
  return buildInfoContainer(title, message, ERROR_COLOR);
}

export function buildNotionOfflineContainer(): ContainerBuilder {
  return buildErrorContainer("## Notion Offline", "`NOTION_TOKEN` is not set in `.env`.");
}

export function buildNotionErrorContainer(
  error: unknown,
  title = "## Notion Error",
): ContainerBuilder {
  return buildErrorContainer(title, `\`\`\`${truncate(getErrorMessage(error), 1500)}\`\`\``);
}

export function getTotalPages(itemCount: number, pageSize: number): number {
  return Math.max(1, Math.ceil(itemCount / pageSize));
}

export function buildPaginationRow(
  prefix: string,
  safePage: number,
  totalPages: number,
  disabled = false,
): ActionRowBuilder<ButtonBuilder> {
  const isFirst = disabled || safePage === 0;
  const isLast = disabled || safePage >= totalPages - 1;

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${prefix}_first`)
      .setLabel("◀◀\uFE0E")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(isFirst),
    new ButtonBuilder()
      .setCustomId(`${prefix}_prev`)
      .setLabel("◀\uFE0E")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(isFirst),
    new ButtonBuilder()
      .setCustomId(`${prefix}_page_indicator`)
      .setLabel(`${safePage + 1}/${totalPages}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`${prefix}_next`)
      .setLabel("▶\uFE0E")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(isLast),
    new ButtonBuilder()
      .setCustomId(`${prefix}_last`)
      .setLabel("▶▶\uFE0E")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(isLast),
  );
}

export function resolvePaginationPage(
  customId: string,
  prefix: string,
  currentPage: number,
  totalPages: number,
): number | null {
  if (customId === `${prefix}_first`) return 0;
  if (customId === `${prefix}_prev`) return Math.max(0, currentPage - 1);
  if (customId === `${prefix}_next`) return Math.min(totalPages - 1, currentPage + 1);
  if (customId === `${prefix}_last`) return totalPages - 1;
  return null;
}

export function getBotClient(interaction: { client: unknown }): LuxieBotClient {
  return interaction.client as LuxieBotClient;
}

export async function attachInteractiveView(
  interaction: ChatInputCommandInteraction,
  options: {
    render: (disabled: boolean) => ContainerBuilder;
    interactive: boolean;
    ownerOnlyMessage?: string;
    timeoutMs?: number;
    onAction: (componentInteraction: MessageComponentInteraction) => Promise<boolean> | boolean;
  },
): Promise<Message> {
  const response = await interaction.editReply(v2Payload(options.render(false)));
  if (!options.interactive) return response;

  const collector = response.createMessageComponentCollector({
    time: options.timeoutMs ?? DEFAULT_COLLECTOR_TIMEOUT_MS,
  });

  collector.on("collect", async (componentInteraction) => {
    try {
      if (options.ownerOnlyMessage && componentInteraction.user.id !== interaction.user.id) {
        await componentInteraction.reply({
          content: options.ownerOnlyMessage,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const shouldUpdate = await options.onAction(componentInteraction);
      if (shouldUpdate) {
        await componentInteraction.update(v2Update(options.render(false)));
      }
    } catch (error) {
      console.error("Failed to handle component interaction:", error);
    }
  });

  collector.on("end", async () => {
    try {
      await interaction.editReply(v2Update(options.render(true)));
    } catch {
      // Message deleted or interaction token expired.
    }
  });

  return response;
}
