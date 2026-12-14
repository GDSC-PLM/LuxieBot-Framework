import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  MessageFlags,
} from "discord.js";
import { isFullBlock, type Client as NotionClient } from "@notionhq/client";
import type {
  BlockObjectResponse,
  RichTextItemResponse,
} from "@notionhq/client/build/src/api-endpoints";
import { type ChatCommand } from "@/types/discord";
import { type LuxieBotClient } from "@/structures/LuxieBotClient";

const QUICK_LINKS_PAGE_URL =
  "https://app.notion.com/p/Quick-Links-39cc5d8d20d080f28aadd42c8814e326?t=433c5d8d20d08046941e00a95bbe540d";
const QUICK_LINKS_PAGE_ID = "39cc5d8d-20d0-80f2-8aad-d42c8814e326";
const MAX_DISPLAY_LENGTH = 3800;

interface QuickLinkItem {
  label: string;
  url: string;
}

function extractPlainText(richText: RichTextItemResponse[]): string {
  return richText
    .map((item) => item.plain_text)
    .join("")
    .trim();
}

function getItemHref(item: RichTextItemResponse): string | null {
  return item.href ?? (item.type === "text" ? (item.text.link?.url ?? null) : null);
}

function notionPageUrl(blockId: string): string {
  return `https://www.notion.so/${blockId.replace(/-/g, "")}`;
}

function getBlockRichText(block: BlockObjectResponse): RichTextItemResponse[] | null {
  switch (block.type) {
    case "paragraph":
      return block.paragraph.rich_text;
    case "bulleted_list_item":
      return block.bulleted_list_item.rich_text;
    case "numbered_list_item":
      return block.numbered_list_item.rich_text;
    case "to_do":
      return block.to_do.rich_text;
    case "callout":
      return block.callout.rich_text;
    case "quote":
      return block.quote.rich_text;
    default:
      return null;
  }
}

function extractLinksFromRichText(richText: RichTextItemResponse[]): QuickLinkItem[] {
  return richText
    .map((item) => ({ item, href: getItemHref(item) }))
    .filter((entry): entry is { item: RichTextItemResponse; href: string } => Boolean(entry.href))
    .map(({ item, href }) => ({
      label: item.plain_text.trim() || href,
      url: href,
    }));
}

function extractLinksFromBlock(block: BlockObjectResponse): QuickLinkItem[] {
  switch (block.type) {
    case "bookmark": {
      const caption = extractPlainText(block.bookmark.caption);
      return [{ label: caption || block.bookmark.url, url: block.bookmark.url }];
    }
    case "link_preview":
      return [{ label: block.link_preview.url, url: block.link_preview.url }];
    case "child_page":
      return [
        {
          label: block.child_page.title || "Untitled Page",
          url: notionPageUrl(block.id),
        },
      ];
    case "child_database":
      return [
        {
          label: block.child_database.title || "Untitled Database",
          url: notionPageUrl(block.id),
        },
      ];
    default: {
      const richText = getBlockRichText(block);
      return richText ? extractLinksFromRichText(richText) : [];
    }
  }
}

async function listAllBlockChildren(
  notion: NotionClient,
  blockId: string,
): Promise<BlockObjectResponse[]> {
  const blocks: BlockObjectResponse[] = [];
  let cursor: string | undefined;

  do {
    const response = await notion.blocks.children.list({
      block_id: blockId,
      page_size: 100,
      start_cursor: cursor,
    });

    for (const block of response.results) {
      if (isFullBlock(block)) {
        blocks.push(block);
      }
    }

    cursor = response.has_more ? (response.next_cursor ?? undefined) : undefined;
  } while (cursor);

  return blocks;
}

async function collectLinksFromBlocks(
  notion: NotionClient,
  blocks: BlockObjectResponse[],
): Promise<QuickLinkItem[]> {
  const childCollections = await Promise.all(
    blocks.map(async (block) => {
      const isLayoutContainer =
        block.has_children && block.type !== "child_page" && block.type !== "child_database";
      if (!isLayoutContainer) return [];

      const children = await listAllBlockChildren(notion, block.id);
      return collectLinksFromBlocks(notion, children);
    }),
  );

  const items: QuickLinkItem[] = [];
  for (const [i, block] of blocks.entries()) {
    items.push(...extractLinksFromBlock(block));
    const children = childCollections[i];
    if (children) {
      items.push(...children);
    }
  }

  return items;
}

async function fetchQuickLinks(notion: NotionClient): Promise<QuickLinkItem[]> {
  const rootBlocks = await listAllBlockChildren(notion, QUICK_LINKS_PAGE_ID);
  return collectLinksFromBlocks(notion, rootBlocks);
}

function truncateContent(text: string): string {
  if (text.length <= MAX_DISPLAY_LENGTH) return text;

  const budget = MAX_DISPLAY_LENGTH - 20;
  const cutIndex = text.lastIndexOf("\n", budget);
  const sliceEnd = cutIndex > 0 ? cutIndex : budget;
  return `${text.slice(0, sliceEnd)}\n\n*...truncated*`;
}

function formatQuickLinksContent(items: QuickLinkItem[]): string {
  if (items.length === 0) {
    return "*No quick links found on the Notion page.*";
  }

  const lines = items.map((item) => `• **[${item.label}](${item.url})**`);
  return truncateContent(lines.join("\n"));
}

function buildQuickLinksContainer(content: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(0x2f3438)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`[**GDGoC PLM Quick Links**](${QUICK_LINKS_PAGE_URL})`),
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content));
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
  usage: "/quicklinks",
  data: new SlashCommandBuilder()
    .setName("quicklinks")
    .setDescription("Browse quick links curated from GDGoC"),

  async execute(interaction) {
    await interaction.deferReply();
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
      const items = await fetchQuickLinks(botClient.notion);
      const content = formatQuickLinksContent(items);

      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [buildQuickLinksContainer(content)],
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error("Failed to load Notion quick links:", error);
      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          buildErrorContainer("## Notion Error", `\`\`\`${getErrorMessage(error)}\`\`\``),
        ],
      });
    }
  },
};

export default command;
