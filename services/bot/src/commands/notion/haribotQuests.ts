import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ComponentType,
  ContainerBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SeparatorBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type SendableChannels,
} from "discord.js";
import { isFullPage, type Client as NotionClient } from "@notionhq/client";
import type { PageObjectResponse } from "@notionhq/client/build/src/api-endpoints";
import type { ChatCommand } from "@/types/discord";
import type { LuxieBotClient } from "@/structures/LuxieBotClient";

const HARIBOT_QUESTS_URL = "https://app.notion.com/p/27bc5d8d20d0806da65fd901b24804d7";
const HARIBOT_QUESTS_DATA_SOURCE_ID = "27bc5d8d-20d0-808a-8c85-000b7c543c81";
const HARIBOT_PROFILES_URL = "https://app.notion.com/p/27bc5d8d20d080239921fb9805c3fe88";
const HARIBOT_PROFILES_DATA_SOURCE_ID = "27bc5d8d-20d0-8005-bf88-000b02430521";
const DAILY_CHECKIN_URL = "https://app.notion.com/p/390c5d8d20d08010941bee8d607a8908";
const DAILY_CHECKIN_DATA_SOURCE_ID = "390c5d8d-20d0-80d6-b389-000bfdab88e1";
const PROFILE_DAILY_CHECKIN_PROPERTY = "Daily Check in\u00a0";
const DAILY_CHECKIN_XP = 10;

const ACCENT_COLOR = 0xfbec5d;
const REMINDER_COLOR = 0xfbbc04;
const ERROR_COLOR = 0xff0000;
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const PAGE_SIZE = 5;
const LEADERBOARD_PAGE_SIZE = 10;
const COLLECTOR_TIMEOUT_MS = 120_000;
const CACHE_TTL_MS = 30_000;

type QuestProperties = PageObjectResponse["properties"];
type QuestProperty = QuestProperties[string];

export interface HaribotQuest {
  id: string;
  title: string;
  description: string;
  difficulty: string;
  xp: number | null;
  gold: number | null;
  rewardText: string | null;
  guild: string;
  expiresAt: string | null;
  expiresAtTimestamp: number | null;
  claimedByIds: string[];
  url: string;
}

export interface HaribotProfile {
  id: string;
  name: string;
  rank: number | null;
  xp: number;
  gold: number;
  mana: number;
  guilds: string[];
  notionUserIds: string[];
  notionUserNames: string[];
  recentQuestIds: string[];
  url: string;
}

type LeaderboardSort = "xp" | "gold" | "mana";

let cachedQuests: {
  data: HaribotQuest[];
  expiresAt: number;
} | null = null;

let cachedLeaderboard: {
  data: HaribotProfile[];
  expiresAt: number;
} | null = null;

function manilaDate(value: Date | string = new Date()): string {
  const date = new Date(value);
  return new Date(date.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

function addDays(dateString: string, days: number): string {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(fromDate: string, toDate: string): number {
  const from = new Date(`${fromDate}T00:00:00Z`).getTime();
  const to = new Date(`${toDate}T00:00:00Z`).getTime();
  return Math.round((to - from) / 86_400_000);
}

function findProperty(
  properties: QuestProperties,
  candidates: string[],
): QuestProperty | undefined {
  const entries = Object.entries(properties);
  for (const candidate of candidates) {
    const target = candidate.toLowerCase();
    const match = entries.find(([key]) => key.trim().toLowerCase() === target);
    if (match) return match[1];
  }
  return undefined;
}

function joinRichText(
  items: Array<{
    type: string;
    plain_text: string;
    mention?: { type: string };
  }>,
): string {
  return items
    .filter((t) => !(t.type === "mention" && t.mention?.type === "custom_emoji"))
    .map((t) => t.plain_text)
    .join("")
    .trim();
}

function extractText(prop: QuestProperty | undefined): string {
  if (!prop) return "";
  switch (prop.type) {
    case "title":
      return joinRichText(prop.title);
    case "rich_text":
      return joinRichText(prop.rich_text);
    case "select":
      return prop.select?.name?.trim() ?? "";
    case "status":
      return prop.status?.name?.trim() ?? "";
    case "multi_select":
      return prop.multi_select
        .map((s) => s.name.trim())
        .filter(Boolean)
        .join(", ");
    case "formula":
      if (prop.formula.type === "string") return prop.formula.string?.trim() ?? "";
      if (prop.formula.type === "number" && prop.formula.number !== null) {
        return String(prop.formula.number);
      }
      return "";
    default:
      return "";
  }
}

function extractNumber(prop: QuestProperty | undefined): number | null {
  if (!prop) return null;
  if (prop.type === "number") return prop.number;
  if (prop.type === "formula" && prop.formula.type === "number") return prop.formula.number;
  return null;
}

function extractPersonName(prop: QuestProperty | undefined): string {
  return extractPeopleNames(prop)[0] ?? "";
}

function extractPeopleIds(prop: QuestProperty | undefined): string[] {
  if (!prop) return [];
  if (prop.type === "people") {
    return prop.people.map((person) => person.id);
  }
  if (prop.type === "created_by") {
    return [prop.created_by.id];
  }
  return [];
}

function extractPeopleNames(prop: QuestProperty | undefined): string[] {
  if (!prop) return [];
  if (prop.type === "people") {
    return prop.people
      .map((person) => ("name" in person ? (person.name?.trim() ?? "") : ""))
      .filter(Boolean);
  }
  if (prop.type === "created_by" && "name" in prop.created_by) {
    const name = prop.created_by.name?.trim();
    return name ? [name] : [];
  }
  return [];
}

function extractRelationIds(prop: QuestProperty | undefined): string[] {
  if (!prop || prop.type !== "relation") return [];
  return prop.relation.map((rel) => rel.id);
}

function extractMultiSelect(prop: QuestProperty | undefined): string[] {
  if (!prop) return [];
  if (prop.type === "multi_select") {
    return prop.multi_select.map((s) => s.name.trim()).filter(Boolean);
  }
  if (prop.type === "select" && prop.select?.name) {
    return [prop.select.name.trim()];
  }
  return [];
}

function extractTitle(properties: QuestProperties): string {
  for (const prop of Object.values(properties)) {
    if (prop.type === "title") {
      const text = extractText(prop);
      if (text) return text;
    }
  }
  return "Untitled Quest";
}

function isQuestApproved(properties: QuestProperties): boolean {
  const approvalCheckbox = findProperty(properties, [
    "Share on Discord",
    "Discord Approved",
    "Approved",
    "Published",
    "Active",
  ]);
  if (approvalCheckbox?.type === "checkbox") {
    return approvalCheckbox.checkbox;
  }

  const statusProp = findProperty(properties, ["Status", "State"]);
  if (statusProp?.type === "status" || statusProp?.type === "select") {
    const status = extractText(statusProp).toLowerCase();
    if (!status) return true;
    const blocked = [
      "draft",
      "archived",
      "canceled",
      "cancelled",
      "closed",
      "expired",
      "completed",
      "done",
    ];
    if (blocked.includes(status)) return false;
  }

  return true;
}

function parseQuestPage(page: PageObjectResponse): HaribotQuest {
  const props = page.properties;

  const title = extractTitle(props).slice(0, 100);
  const description =
    extractText(findProperty(props, ["Description", "Details", "Summary", "Instructions"])) ||
    "No description provided. Open the quest in Notion for full details.";
  const difficulty =
    extractText(findProperty(props, ["Difficulty", "Level", "Tier"])) || "Unspecified";
  const guild =
    extractText(
      findProperty(props, ["Guild", "Guild Type", "Quest Type", "Department", "Track"]),
    ) || "General";

  const xp = extractNumber(findProperty(props, ["XP Amount", "XP", "XP Reward", "Experience"]));
  const gold = extractNumber(findProperty(props, ["Gold Amount", "Gold", "Gold Reward", "Coins"]));
  const rewardText =
    extractText(findProperty(props, ["Reward", "Rewards", "Prize"])) ||
    [
      extractText(findProperty(props, ["XP Reward"])),
      extractText(findProperty(props, ["Gold Reward"])),
      extractText(findProperty(props, ["Mana Reward"])),
    ]
      .filter(Boolean)
      .join(" + ") ||
    null;

  const dateProp = findProperty(props, [
    "Expiration",
    "Expiration Date",
    "Expires",
    "Expiry",
    "Deadline",
    "Due Date",
    "Dates",
    "Date",
  ]);
  const rawDate =
    dateProp?.type === "date" ? (dateProp.date?.end ?? dateProp.date?.start ?? null) : null;
  const expiresAt = rawDate ? (rawDate.length === 10 ? rawDate : manilaDate(rawDate)) : null;
  const expiresAtTimestamp = rawDate && rawDate.includes("T") ? new Date(rawDate).getTime() : null;

  const claimedByIds = extractPeopleIds(
    findProperty(props, ["Claimed by:", "Claimed by", "Claimed"]),
  );

  return {
    id: page.id,
    title,
    description,
    difficulty,
    xp,
    gold,
    rewardText,
    guild,
    expiresAt,
    expiresAtTimestamp,
    claimedByIds,
    url: page.url,
  };
}

function getDifficultyEmoji(difficulty: string): string | undefined {
  const normalized = difficulty.trim().toLowerCase();
  const emojiMap: Record<string, string> = {
    easy: "🟢",
    mid: "🟡",
    hard: "🔴",
  };
  return emojiMap[normalized];
}

function formatDifficulty(difficulty: string): string {
  const emoji = getDifficultyEmoji(difficulty);
  return `${emoji} ${difficulty}`;
}

function formatBoardGuilds(guild: string): string {
  const guilds = guild
    .split(",")
    .map((g) => g.trim())
    .filter(Boolean);
  if (guilds.length <= 1) return guild;
  return guilds.map((g) => g.replace(/\s+Guild$/i, "")).join(", ");
}

function formatBoardExpiration(expiresAt: string | null, today: string): string {
  if (!expiresAt) return "⏳ No expiration";
  const diff = daysBetween(today, expiresAt);
  if (diff === 0) return "⏰ Expires today";
  if (diff === 1) return "⏰ Expires tomorrow";
  if (diff <= 3) return `⏳ ${diff}d left`;
  return `⏳ ${expiresAt}`;
}

function formatReward(quest: HaribotQuest): string {
  const parts: string[] = [];

  if (quest.xp !== null) {
    parts.push(`🔋 ${quest.xp.toLocaleString()} XP`);
  }
  if (quest.gold !== null) {
    parts.push(`💰 ${quest.gold.toLocaleString()} Gold`);
  }

  return parts.length > 0 ? parts.join(" + ") : quest.rewardText || "See Notion";
}

function formatExpiration(expiresAt: string | null, today: string): string {
  if (!expiresAt) return "No expiration";
  const diff = daysBetween(today, expiresAt);
  if (diff === 0) return `\`${expiresAt}\` (⏰ Expires today!)`;
  if (diff === 1) return `\`${expiresAt}\` (⏰ Expires tomorrow)`;
  if (diff <= 3) return `\`${expiresAt}\` (⏳ ${diff} days left)`;
  return `\`${expiresAt}\``;
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 3).trimEnd()}...`;
}

export async function fetchActiveQuests(
  notion: NotionClient,
  bypassCache = false,
): Promise<HaribotQuest[]> {
  const now = Date.now();
  if (!bypassCache && cachedQuests && cachedQuests.expiresAt > now) {
    return cachedQuests.data;
  }

  const today = manilaDate();
  const quests: HaribotQuest[] = [];
  let cursor: string | undefined;

  do {
    const data = await notion.dataSources.query({
      data_source_id: HARIBOT_QUESTS_DATA_SOURCE_ID,
      page_size: 100,
      start_cursor: cursor,
    });

    for (const page of data.results) {
      if (!isFullPage(page)) continue;
      if (!isQuestApproved(page.properties)) continue;

      const quest = parseQuestPage(page);
      if (quest.expiresAt && quest.expiresAt < today) continue;
      if (quest.expiresAtTimestamp !== null && quest.expiresAtTimestamp < now) continue;

      quests.push(quest);
    }

    cursor = data.has_more ? (data.next_cursor ?? undefined) : undefined;
  } while (cursor);

  quests.sort((a, b) => {
    if (a.expiresAt && b.expiresAt) return a.expiresAt.localeCompare(b.expiresAt);
    if (a.expiresAt) return -1;
    if (b.expiresAt) return 1;
    return a.title.localeCompare(b.title);
  });

  cachedQuests = {
    data: quests,
    expiresAt: now + CACHE_TTL_MS,
  };
  return quests;
}

function parseProfilePage(page: PageObjectResponse): HaribotProfile {
  const props = page.properties;
  const personProp = findProperty(props, ["Person"]);
  const respondentProp = findProperty(props, ["Respondent"]);

  const name =
    extractText(findProperty(props, ["Name"])) ||
    extractPersonName(personProp) ||
    extractPersonName(respondentProp);

  const notionUserIds = Array.from(
    new Set([...extractPeopleIds(personProp), ...extractPeopleIds(respondentProp)]),
  );
  const notionUserNames = Array.from(
    new Set([...extractPeopleNames(personProp), ...extractPeopleNames(respondentProp)]),
  );

  return {
    id: page.id,
    name: truncate(name, 80),
    rank: extractNumber(findProperty(props, ["Rank"])),
    xp: extractNumber(findProperty(props, ["Overall XP", "XP"])) ?? 0,
    gold: extractNumber(findProperty(props, ["Current Gold", "Gold"])) ?? 0,
    mana: extractNumber(findProperty(props, ["Mana"])) ?? 0,
    guilds: extractMultiSelect(findProperty(props, ["Guild", "Guilds"])),
    notionUserIds,
    notionUserNames,
    recentQuestIds: extractRelationIds(
      findProperty(props, ["Recent Quest", "Recent Quests", "Claimed Quests"]),
    ),
    url: page.url,
  };
}

function isQuestClaimedByProfile(quest: HaribotQuest, profile: HaribotProfile): boolean {
  if (profile.recentQuestIds.includes(quest.id)) return true;
  return quest.claimedByIds.some((id) => profile.notionUserIds.includes(id));
}

function findMatchingProfile(
  profiles: HaribotProfile[],
  query: string | null,
  interaction: ChatInputCommandInteraction,
): HaribotProfile | null {
  if (query) {
    const q = query.toLowerCase();
    return (
      profiles.find((p) => p.id === query) ??
      profiles.find((p) => p.name.toLowerCase() === q) ??
      profiles.find((p) => p.notionUserNames.some((n) => n.toLowerCase() === q)) ??
      profiles.find((p) => p.name.toLowerCase().includes(q)) ??
      null
    );
  }

  const memberDisplayName =
    interaction.member && "displayName" in interaction.member
      ? interaction.member.displayName
      : null;
  const candidates = [memberDisplayName, interaction.user.globalName, interaction.user.username]
    .map((value) => value?.trim().toLowerCase())
    .filter((value): value is string => Boolean(value));

  for (const candidate of candidates) {
    const match =
      profiles.find((p) => p.name.toLowerCase() === candidate) ??
      profiles.find((p) => p.notionUserNames.some((n) => n.toLowerCase() === candidate));
    if (match) return match;
  }

  return null;
}

export async function fetchLeaderboard(
  notion: NotionClient,
  bypassCache = false,
): Promise<HaribotProfile[]> {
  const now = Date.now();
  if (!bypassCache && cachedLeaderboard && cachedLeaderboard.expiresAt > now) {
    return cachedLeaderboard.data;
  }

  const profiles: HaribotProfile[] = [];
  let cursor: string | undefined;

  do {
    const data = await notion.dataSources.query({
      data_source_id: HARIBOT_PROFILES_DATA_SOURCE_ID,
      page_size: 100,
      start_cursor: cursor,
    });

    for (const page of data.results) {
      if (!isFullPage(page)) continue;
      profiles.push(parseProfilePage(page));
    }

    cursor = data.has_more ? (data.next_cursor ?? undefined) : undefined;
  } while (cursor);

  profiles.sort((a, b) => b.xp - a.xp || b.gold - a.gold || a.name.localeCompare(b.name));

  cachedLeaderboard = {
    data: profiles,
    expiresAt: now + CACHE_TTL_MS,
  };
  return profiles;
}

function buildPaginationRow(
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

function resolvePaginationPage(
  customId: string,
  prefix: string,
  currentPage: number,
  totalPages: number,
): number {
  if (customId === `${prefix}_first`) return 0;
  if (customId === `${prefix}_prev`) return Math.max(0, currentPage - 1);
  if (customId === `${prefix}_next`) return Math.min(totalPages - 1, currentPage + 1);
  if (customId === `${prefix}_last`) return totalPages - 1;
  return currentPage;
}

function buildErrorContainer(title: string, message: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(ERROR_COLOR)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(title))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(message));
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function buildQuestDetailContainer(
  quest: HaribotQuest,
  includeBackButton = false,
  disabled = false,
): ContainerBuilder {
  const today = manilaDate();
  const metaLines = [
    formatDifficulty(quest.difficulty),
    `🛡️ ${quest.guild}`,
    `${formatReward(quest)}`,
    `⏳ ${formatExpiration(quest.expiresAt, today)}`,
  ].join("\n");

  const buttons: ButtonBuilder[] = [
    new ButtonBuilder().setLabel("Notion").setStyle(ButtonStyle.Link).setURL(quest.url),
  ];

  if (includeBackButton) {
    buttons.unshift(
      new ButtonBuilder()
        .setCustomId("quests_back")
        .setLabel("◀")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
    );
  }

  return new ContainerBuilder()
    .setAccentColor(ACCENT_COLOR)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${quest.title}`))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(truncate(quest.description, 1500)),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(metaLines))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons));
}

function buildQuestBoardContainer(
  quests: HaribotQuest[],
  page: number,
  filters: {
    guild?: string | null;
    difficulty?: string | null;
    player?: string | null;
  },
  disabled = false,
): ContainerBuilder {
  const totalPages = Math.max(1, Math.ceil(quests.length / PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const slice = quests.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const today = manilaDate();

  const filterLabels: string[] = [];
  if (filters.guild) filterLabels.push(`Guild: **${filters.guild}**`);
  if (filters.difficulty) filterLabels.push(`Difficulty: **${filters.difficulty}**`);
  if (filters.player) filterLabels.push(`Hiding claimed for **${filters.player}**`);
  const filterSubtitle = filterLabels.length ? `\n*${filterLabels.join(" | ")}*` : "";

  const container = new ContainerBuilder()
    .setAccentColor(ACCENT_COLOR)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `[**Haribot Quests**](${HARIBOT_QUESTS_URL})${filterSubtitle}`,
      ),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  if (slice.length === 0) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "No approved, unexpired quests match your filters right now.",
      ),
    );
    return container;
  }

  const listBody = slice
    .map((quest, index) => {
      const diffEmoji = getDifficultyEmoji(quest.difficulty);
      const titleLine = `${diffEmoji ? `${diffEmoji} ` : ""}**[${quest.title}](${quest.url})**`;

      const guilds = formatBoardGuilds(quest.guild);
      const exp = formatBoardExpiration(quest.expiresAt, today);

      return [titleLine, `-# 🛡️ ${guilds}`, `-# **${formatReward(quest)}**`, `-# ${exp}`].join(
        "\n",
      );
    })
    .join("\n\n");

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(truncate(listBody, 3500)));

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId("quests_select")
    .setPlaceholder("Inspect a quest")
    .setDisabled(disabled)
    .addOptions(
      slice.map((quest) =>
        new StringSelectMenuOptionBuilder().setLabel(truncate(quest.title, 100)).setValue(quest.id),
      ),
    );

  container.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu),
  );

  if (totalPages > 1) {
    container.addActionRowComponents(buildPaginationRow("quests", safePage, totalPages, disabled));
  }

  return container;
}

export function buildRemindersContainer(
  expiringQuests: HaribotQuest[],
  withinDays: number,
  today = manilaDate(),
): ContainerBuilder {
  const lines = expiringQuests.slice(0, 10).map((quest) => {
    const diff = quest.expiresAt ? daysBetween(today, quest.expiresAt) : withinDays;
    const urgency =
      diff === 0 ? "Expires today!" : diff === 1 ? "Expires tomorrow!" : `Expires in ${diff} days`;
    return `| **[${quest.title}](${quest.url})** — ${urgency} (\`${quest.expiresAt}\`)\n  Guild: \`${quest.guild}\` | Reward: **${formatReward(quest)}**`;
  });

  return new ContainerBuilder()
    .setAccentColor(REMINDER_COLOR)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ⏰ HARIQUESTS — Expiring Soon (Next ${withinDays} Day${withinDays === 1 ? "" : "s"})`,
      ),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join("\n\n")));
}

export async function postQuestExpirationReminders(
  notion: NotionClient,
  channel: SendableChannels,
  withinDays = 3,
): Promise<number> {
  const today = manilaDate();
  const cutoff = addDays(today, withinDays);
  const quests = await fetchActiveQuests(notion, true);
  const expiring = quests.filter(
    (quest) => quest.expiresAt !== null && quest.expiresAt >= today && quest.expiresAt <= cutoff,
  );

  if (expiring.length === 0) return 0;

  await channel.send({
    flags: MessageFlags.IsComponentsV2,
    components: [buildRemindersContainer(expiring, withinDays, today)],
    allowedMentions: { parse: [] },
  });

  return expiring.length;
}

async function handleBoardSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  const guildFilter = interaction.options.getString("guild")?.trim() || null;
  const difficultyFilter = interaction.options.getString("difficulty")?.trim() || null;
  const playerQuery = interaction.options.getString("player")?.trim() || null;

  const [allQuests, profiles] = await Promise.all([
    fetchActiveQuests(notion),
    fetchLeaderboard(notion),
  ]);

  const activeProfile = findMatchingProfile(profiles, playerQuery, interaction);
  if (playerQuery && !activeProfile) {
    return interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [
        buildErrorContainer(
          "## Profile Not Found",
          `Could not find a Notion profile matching \`${playerQuery}\`.`,
        ),
      ],
    });
  }

  const boardFilters = {
    guild: guildFilter,
    difficulty: difficultyFilter,
    player: activeProfile?.name ?? null,
  };

  const filtered = allQuests.filter((quest) => {
    if (guildFilter && quest.guild.toLowerCase() !== guildFilter.toLowerCase()) return false;
    if (difficultyFilter && quest.difficulty.toLowerCase() !== difficultyFilter.toLowerCase()) {
      return false;
    }
    if (activeProfile && isQuestClaimedByProfile(quest, activeProfile)) return false;
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  let currentPage = 0;
  let selectedQuest: HaribotQuest | null = null;

  const response = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    components: [buildQuestBoardContainer(filtered, currentPage, boardFilters)],
    allowedMentions: { parse: [] },
  });

  if (filtered.length === 0) return;

  const collector = response.createMessageComponentCollector({
    time: COLLECTOR_TIMEOUT_MS,
  });

  collector.on("collect", async (i) => {
    if (i.user.id !== interaction.user.id) {
      return i.reply({
        content: "Only the user who ran `/quests` can interact with this board.",
        flags: MessageFlags.Ephemeral,
      });
    }

    if (i.isStringSelectMenu() && i.customId === "quests_select") {
      const quest = filtered.find((q) => q.id === i.values[0]);
      if (!quest) return;
      selectedQuest = quest;
      return i.update({
        components: [buildQuestDetailContainer(quest, true)],
        allowedMentions: { parse: [] },
      });
    }

    if (!i.isButton()) return;

    if (i.customId === "quests_back") {
      selectedQuest = null;
    } else {
      currentPage = resolvePaginationPage(i.customId, "quests", currentPage, totalPages);
    }

    return i.update({
      components: [buildQuestBoardContainer(filtered, currentPage, boardFilters)],
      allowedMentions: { parse: [] },
    });
  });

  collector.on("end", async () => {
    try {
      const disabledComponent = selectedQuest
        ? buildQuestDetailContainer(selectedQuest, true, true)
        : buildQuestBoardContainer(filtered, currentPage, boardFilters, true);
      await interaction.editReply({
        components: [disabledComponent],
        allowedMentions: { parse: [] },
      });
    } catch {}
  });
}

async function handleDetailsSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  const query = interaction.options.getString("quest", true).trim();
  const quests = await fetchActiveQuests(notion);

  const exact =
    quests.find((q) => q.id === query) ??
    quests.find((q) => q.title.toLowerCase() === query.toLowerCase()) ??
    quests.find((q) => q.title.toLowerCase().includes(query.toLowerCase()));

  if (!exact) {
    return interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [
        buildErrorContainer(
          "## Quest Not Found",
          `Could not find an approved, unexpired quest matching \`${query}\`. Try \`/quests board\` to browse active quests.`,
        ),
      ],
    });
  }

  return interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    components: [buildQuestDetailContainer(exact)],
    allowedMentions: { parse: [] },
  });
}

async function handleRemindersSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  const hasPermission =
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) ||
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
    interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);

  if (!hasPermission) {
    return interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [
        buildErrorContainer(
          "## Permission Required",
          "You need `Manage Messages` or `Manage Server` permissions to post quest reminders.",
        ),
      ],
    });
  }

  const targetChannel = interaction.options.getChannel("channel") ?? interaction.channel;
  const withinDays = interaction.options.getInteger("days") ?? 3;

  if (!targetChannel || !("isSendable" in targetChannel) || !targetChannel.isSendable()) {
    return interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [
        buildErrorContainer("## Invalid Channel", "Please choose a text or announcement channel."),
      ],
    });
  }

  const count = await postQuestExpirationReminders(notion, targetChannel, withinDays);

  const summary =
    count > 0
      ? `Posted reminders for **${count}** quest${count === 1 ? "" : "s"} expiring within **${withinDays}** day${withinDays === 1 ? "" : "s"} to <#${targetChannel.id}>.`
      : `No approved quests are expiring within the next **${withinDays}** day${withinDays === 1 ? "" : "s"}.`;

  return interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    components: [
      new ContainerBuilder()
        .setAccentColor(ACCENT_COLOR)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent("## ⏰ Quest Reminders"))
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(summary)),
    ],
  });
}

const SORT_LABELS: Record<LeaderboardSort, string> = {
  xp: "Overall XP",
  gold: "Current Gold",
  mana: "Mana",
};

function formatPlacement(position: number): string {
  if (position === 1) return "🥇";
  if (position === 2) return "🥈";
  if (position === 3) return "🥉";
  return `**${position}.**`;
}

function buildLeaderboardContainer(
  profiles: HaribotProfile[],
  page: number,
  options: { guild?: string | null; sort: LeaderboardSort },
  disabled = false,
): ContainerBuilder {
  const totalPages = Math.max(1, Math.ceil(profiles.length / LEADERBOARD_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const slice = profiles.slice(
    safePage * LEADERBOARD_PAGE_SIZE,
    (safePage + 1) * LEADERBOARD_PAGE_SIZE,
  );

  const metaParts = [
    `Sorted by **${SORT_LABELS[options.sort]}**`,
    `**${profiles.length}** players`,
  ];
  if (options.guild) metaParts.unshift(`Guild: **${options.guild}**`);

  const container = new ContainerBuilder()
    .setAccentColor(ACCENT_COLOR)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `[**Leaderboards**](${HARIBOT_PROFILES_URL})\n*${metaParts.join(" | ")}*`,
      ),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true));

  if (slice.length === 0) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent("No user profiles match your filters right now."),
    );
    return container;
  }

  const listBody = slice
    .map((profile, index) => {
      const position = safePage * LEADERBOARD_PAGE_SIZE + index + 1;
      const guildTag = ` | ${profile.guilds.join(", ")}`;
      return [
        `${formatPlacement(position)} **[${profile.name}](${profile.url})**${guildTag}`,
        `-# ** 🔋 ${profile.xp.toLocaleString()} XP** | 🪙 ${profile.gold.toLocaleString()} Gold | 🔮 ${profile.mana.toLocaleString()} Mana`,
      ].join("\n");
    })
    .join("\n\n");

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(truncate(listBody, 3500)));

  if (totalPages > 1) {
    container.addActionRowComponents(
      buildPaginationRow("leaderboard", safePage, totalPages, disabled),
    );
  }

  return container;
}

async function handleLeaderboardSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  const guildFilter = interaction.options.getString("guild")?.trim() || null;
  const sort = (interaction.options.getString("sort") as LeaderboardSort | null) ?? "xp";

  const allProfiles = await fetchLeaderboard(notion);
  const filtered = allProfiles
    .filter((profile) => {
      if (!guildFilter) return true;
      return profile.guilds.some((g) => g.toLowerCase() === guildFilter.toLowerCase());
    })
    .sort((a, b) => {
      if (sort === "gold") return b.gold - a.gold || b.xp - a.xp || a.name.localeCompare(b.name);
      if (sort === "mana") return b.mana - a.mana || b.xp - a.xp || a.name.localeCompare(b.name);
      return b.xp - a.xp || b.gold - a.gold || a.name.localeCompare(b.name);
    });

  const totalPages = Math.max(1, Math.ceil(filtered.length / LEADERBOARD_PAGE_SIZE));
  let currentPage = 0;

  const response = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    components: [
      buildLeaderboardContainer(filtered, currentPage, {
        guild: guildFilter,
        sort,
      }),
    ],
    allowedMentions: { parse: [] },
  });

  if (totalPages <= 1) return;

  const collector = response.createMessageComponentCollector({
    time: COLLECTOR_TIMEOUT_MS,
  });

  collector.on("collect", async (i) => {
    if (i.user.id !== interaction.user.id) {
      return i.reply({
        content: "Only the user who ran `/quests leaderboard` can interact with this leaderboard.",
        flags: MessageFlags.Ephemeral,
      });
    }

    if (!i.isButton()) return;

    currentPage = resolvePaginationPage(i.customId, "leaderboard", currentPage, totalPages);

    return i.update({
      components: [
        buildLeaderboardContainer(filtered, currentPage, {
          guild: guildFilter,
          sort,
        }),
      ],
      allowedMentions: { parse: [] },
    });
  });

  collector.on("end", async () => {
    try {
      await interaction.editReply({
        components: [
          buildLeaderboardContainer(filtered, currentPage, { guild: guildFilter, sort }, true),
        ],
        allowedMentions: { parse: [] },
      });
    } catch {}
  });
}

interface DailyCheckinEntry {
  id: string;
  date: string;
  checkedInUserIds: string[];
  url: string;
}

function isTimeoutError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    err.code === "InteractionCollectorError"
  );
}

function parseDailyCheckinPage(page: PageObjectResponse): DailyCheckinEntry | null {
  const dateProp = page.properties.Date;
  const date = dateProp?.type === "date" ? dateProp.date?.start : undefined;
  if (!date) return null;

  const checkedInProp = page.properties["Checked in"];
  const checkedInUserIds =
    checkedInProp?.type === "people" ? checkedInProp.people.map((person) => person.id) : [];

  return {
    id: page.id,
    date,
    checkedInUserIds,
    url: page.url,
  };
}

async function fetchTodayCheckin(
  notion: NotionClient,
  today: string,
): Promise<DailyCheckinEntry | null> {
  const data = await notion.dataSources.query({
    data_source_id: DAILY_CHECKIN_DATA_SOURCE_ID,
    page_size: 10,
    filter: {
      property: "Date",
      date: { equals: today },
    },
  });

  for (const page of data.results) {
    if (!isFullPage(page)) continue;
    const entry = parseDailyCheckinPage(page);
    if (entry) return entry;
  }

  return null;
}

async function findNotionUserByEmail(notion: NotionClient, email: string) {
  const targetEmail = email.trim().toLowerCase();
  let cursor: string | undefined;

  do {
    const response = await notion.users.list({
      start_cursor: cursor,
      page_size: 100,
    });

    const user = response.results.find(
      (u) => u.type === "person" && u.person.email?.toLowerCase() === targetEmail,
    );

    if (user) return user;

    cursor = response.has_more ? (response.next_cursor ?? undefined) : undefined;
  } while (cursor);

  return null;
}

async function findProfileByNotionUserId(
  notion: NotionClient,
  notionUserId: string,
): Promise<PageObjectResponse | null> {
  const data = await notion.dataSources.query({
    data_source_id: HARIBOT_PROFILES_DATA_SOURCE_ID,
    page_size: 5,
    filter: {
      property: "Person",
      people: { contains: notionUserId },
    },
  });

  for (const page of data.results) {
    if (isFullPage(page)) return page;
  }

  return null;
}

function getProfileNumberProperty(page: PageObjectResponse, name: string): number {
  const prop = page.properties[name];
  return prop?.type === "number" && typeof prop.number === "number" ? prop.number : 0;
}

function getProfileRelationIds(page: PageObjectResponse, name: string): string[] {
  const prop = page.properties[name];
  return prop?.type === "relation" ? prop.relation.map((item) => item.id) : [];
}

function getProfileDisplayName(page: PageObjectResponse, fallback: string): string {
  const nameProp = page.properties.Name;
  if (nameProp?.type === "rich_text") {
    const text = nameProp.rich_text
      .map((part) => part.plain_text)
      .join("")
      .trim();
    if (text) return text;
  }
  return fallback;
}

function buildCheckinContainer(entry: DailyCheckinEntry, disabled = false): ContainerBuilder {
  const count = entry.checkedInUserIds.length;
  const label = count === 1 ? "1 player" : `${count} players`;

  const container = new ContainerBuilder()
    .setAccentColor(ACCENT_COLOR)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent("## Daily Check-in"))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        [
          `📅 **Date:** \`${entry.date}\``,
          `🔋 **Reward:** **+${DAILY_CHECKIN_XP} XP**`,
          `👥 **Checked in today:** ${label}`,
          "",
          `Claim your daily check-in below using your Notion email, or open [Daily Check-in in Notion](${entry.url}).`,
        ].join("\n"),
      ),
    );

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`quests:checkin:${entry.id}`)
      .setLabel(`Check in (+${DAILY_CHECKIN_XP} XP)`)
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setLabel("Open in Notion")
      .setStyle(ButtonStyle.Link)
      .setURL(DAILY_CHECKIN_URL),
  );

  container.addActionRowComponents(row);
  return container;
}

function buildCheckinEmailModal(customId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle("Haribot Daily Check-in")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Your Notion Email")
        .setDescription("Used to match your Notion account and Haribot profile")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("checkin_email")
            .setStyle(TextInputStyle.Short)
            .setPlaceholder("name@example.com")
            .setRequired(true),
        ),
    );
}

async function performDailyCheckin(
  notion: NotionClient,
  entryId: string,
  email: string,
): Promise<
  | {
      status: "ok";
      profileName: string;
      previousXp: number;
      newXp: number;
      totalCheckedIn: number;
      url: string;
    }
  | { status: "already_checked_in"; profileName: string; url: string }
  | { status: "user_not_found" }
  | { status: "profile_not_found"; notionUserName: string }
> {
  const notionUser = await findNotionUserByEmail(notion, email);
  if (!notionUser) {
    return { status: "user_not_found" };
  }

  const profilePage = await findProfileByNotionUserId(notion, notionUser.id);
  if (!profilePage) {
    return {
      status: "profile_not_found",
      notionUserName: notionUser.name || email,
    };
  }

  const profileName = getProfileDisplayName(profilePage, notionUser.name || email);

  // Re-fetch both pages right before updating to minimize race conditions
  const freshCheckinPage = await notion.pages.retrieve({ page_id: entryId });
  if (!isFullPage(freshCheckinPage)) {
    throw new Error("Could not retrieve the latest Daily Check-in entry from Notion.");
  }

  const freshProfilePage = await notion.pages.retrieve({
    page_id: profilePage.id,
  });
  if (!isFullPage(freshProfilePage)) {
    throw new Error("Could not retrieve your Haribot profile from Notion.");
  }

  const existingPeopleIds =
    freshCheckinPage.properties["Checked in"]?.type === "people"
      ? freshCheckinPage.properties["Checked in"].people.map((person) => person.id)
      : [];
  const existingRelationIds = getProfileRelationIds(
    freshProfilePage,
    PROFILE_DAILY_CHECKIN_PROPERTY,
  );

  if (existingPeopleIds.includes(notionUser.id) || existingRelationIds.includes(entryId)) {
    return {
      status: "already_checked_in",
      profileName,
      url: freshCheckinPage.url,
    };
  }

  const mergedPeopleIds = Array.from(new Set([...existingPeopleIds, notionUser.id]));
  const mergedRelationIds = Array.from(new Set([...existingRelationIds, entryId]));
  const previousXp = getProfileNumberProperty(freshProfilePage, "Overall XP");
  const newXp = previousXp + DAILY_CHECKIN_XP;

  await notion.pages.update({
    page_id: entryId,
    properties: {
      "Checked in": {
        people: mergedPeopleIds.map((id) => ({ id })),
      },
    },
  });

  await notion.pages.update({
    page_id: profilePage.id,
    properties: {
      [PROFILE_DAILY_CHECKIN_PROPERTY]: {
        relation: mergedRelationIds.map((id) => ({ id })),
      },
      "Overall XP": {
        number: newXp,
      },
      "Newly Obtained XP": {
        number: DAILY_CHECKIN_XP,
      },
    },
  });

  cachedLeaderboard = null;

  return {
    status: "ok",
    profileName,
    previousXp,
    newXp,
    totalCheckedIn: mergedPeopleIds.length,
    url: freshCheckinPage.url,
  };
}

async function handleCheckinButton(
  buttonInteraction: ButtonInteraction,
  notion: NotionClient,
  entryId: string,
  onCheckedIn: (totalCheckedIn: number) => Promise<void>,
) {
  const modalId = `quests:checkin_modal:${buttonInteraction.id}`;
  await buttonInteraction.showModal(buildCheckinEmailModal(modalId));

  let modalSubmission;
  try {
    modalSubmission = await buttonInteraction.awaitModalSubmit({
      filter: (sub) => sub.customId === modalId && sub.user.id === buttonInteraction.user.id,
      time: 120_000,
    });
  } catch (err) {
    if (isTimeoutError(err)) return;
    throw err;
  }

  await modalSubmission.deferReply({ flags: MessageFlags.Ephemeral });

  const email = modalSubmission.fields.getTextInputValue("checkin_email").trim();
  if (!email) {
    await modalSubmission.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [
        buildErrorContainer("## Invalid Email", "Please enter your Notion email address."),
      ],
    });
    return;
  }

  try {
    const result = await performDailyCheckin(notion, entryId, email);

    if (result.status === "user_not_found") {
      await modalSubmission.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          buildErrorContainer(
            "## Notion User Not Found",
            `No Notion account matched \`${email}\`. Please double-check the email you use in Notion.`,
          ),
        ],
      });
      return;
    }

    if (result.status === "profile_not_found") {
      await modalSubmission.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          buildErrorContainer(
            "## Haribot Profile Not Found",
            `Found **${result.notionUserName}** in Notion, but no matching row was found in [Haribot Quests Profiles](${HARIBOT_PROFILES_URL}).`,
          ),
        ],
      });
      return;
    }

    if (result.status === "already_checked_in") {
      await modalSubmission.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          new ContainerBuilder()
            .setAccentColor(REMINDER_COLOR)
            .addTextDisplayComponents(new TextDisplayBuilder().setContent("## Already Checked In"))
            .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
            .addTextDisplayComponents(
              new TextDisplayBuilder().setContent(
                `**${result.profileName}** has already checked in today! Check back tomorrow (UTC+8) or view [today's entry in Notion](${result.url}).`,
              ),
            ),
        ],
        allowedMentions: { parse: [] },
      });
      return;
    }

    await modalSubmission.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [
        new ContainerBuilder()
          .setAccentColor(0x34a853)
          .addTextDisplayComponents(
            new TextDisplayBuilder().setContent("## Daily Check-in Complete!"),
          )
          .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
          .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
              [
                `Welcome back, **${result.profileName}**!`,
                `🔋 **XP Awarded:** +${DAILY_CHECKIN_XP} XP`,
                `⭐ **Overall XP:** \`${result.previousXp}\` → \`${result.newXp}\``,
                `👥 **Checked in today:** ${result.totalCheckedIn}`,
              ].join("\n"),
            ),
          ),
      ],
      allowedMentions: { parse: [] },
    });

    await onCheckedIn(result.totalCheckedIn);
  } catch (error) {
    console.error("Failed to process /quests checkin:", error);
    await modalSubmission.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [
        buildErrorContainer(
          "## Check-in Failed",
          `\`\`\`${truncate(getErrorMessage(error), 1500)}\`\`\``,
        ),
      ],
    });
  }
}

async function handleCheckinSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  const today = manilaDate();
  const entry = await fetchTodayCheckin(notion, today);

  if (!entry) {
    await interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [
        new ContainerBuilder()
          .setAccentColor(REMINDER_COLOR)
          .addTextDisplayComponents(
            new TextDisplayBuilder().setContent("## No Daily Check-in Open"),
          )
          .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
          .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
              `No check-in entry exists for \`${today}\` (UTC+8) yet. Once Notion creates today's row, run \`/quests checkin\` again or open [Daily Check-in](${DAILY_CHECKIN_URL}).`,
            ),
          ),
      ],
      allowedMentions: { parse: [] },
    });
    return;
  }

  let currentEntry = entry;
  const reply = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    components: [buildCheckinContainer(currentEntry)],
    allowedMentions: { parse: [] },
  });

  const collector = reply.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: COLLECTOR_TIMEOUT_MS,
  });

  collector.on("collect", async (buttonInteraction) => {
    if (buttonInteraction.customId !== `quests:checkin:${currentEntry.id}`) return;

    await handleCheckinButton(
      buttonInteraction,
      notion,
      currentEntry.id,
      async (totalCheckedIn) => {
        try {
          const refreshed = await fetchTodayCheckin(notion, today);
          if (refreshed) {
            currentEntry = refreshed;
          } else {
            currentEntry = {
              ...currentEntry,
              checkedInUserIds: Array.from(
                { length: totalCheckedIn },
                (_, idx) => currentEntry.checkedInUserIds[idx] ?? `user-${idx}`,
              ),
            };
          }
          await interaction.editReply({
            components: [buildCheckinContainer(currentEntry)],
            allowedMentions: { parse: [] },
          });
        } catch {}
      },
    );
  });

  collector.on("end", async () => {
    try {
      await interaction.editReply({
        components: [buildCheckinContainer(currentEntry, true)],
        allowedMentions: { parse: [] },
      });
    } catch {}
  });
}

const command: ChatCommand = {
  tag: "notion",
  usage: "/quests [board|details|reminders|leaderboard|checkin]",
  data: new SlashCommandBuilder()
    .setName("quests")
    .setDescription(
      "Browse Haribot Quests, view the leaderboard, inspect rewards, and post deadline reminders",
    )
    .addSubcommand((sub) =>
      sub
        .setName("board")
        .setDescription("Browse approved, unexpired Haribot Quests")
        .addStringOption((opt) =>
          opt
            .setName("guild")
            .setDescription("Filter quests by guild")
            .setAutocomplete(true)
            .setRequired(false),
        )
        .addStringOption((opt) =>
          opt
            .setName("difficulty")
            .setDescription("Filter quests by difficulty")
            .setRequired(false)
            .addChoices(
              { name: "Easy", value: "Easy" },
              { name: "Medium", value: "Medium" },
              { name: "Hard", value: "Hard" },
            ),
        )
        .addStringOption((opt) =>
          opt
            .setName("player")
            .setDescription("Hide quests already claimed by this Notion user")
            .setAutocomplete(true)
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("details")
        .setDescription("View quest details, rewards, and claim link in Notion")
        .addStringOption((opt) =>
          opt
            .setName("quest")
            .setDescription("Quest to inspect")
            .setAutocomplete(true)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("reminders")
        .setDescription("Post upcoming quest expiration reminders to a channel")
        .addChannelOption((opt) =>
          opt
            .setName("channel")
            .setDescription("Channel to post reminders in (defaults to current channel)")
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(false),
        )
        .addIntegerOption((opt) =>
          opt
            .setName("days")
            .setDescription("Include quests expiring within this many days (default: 3)")
            .setMinValue(1)
            .setMaxValue(14)
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("leaderboard")
        .setDescription("View the Haribot Quests XP leaderboard")
        .addStringOption((opt) =>
          opt
            .setName("guild")
            .setDescription("Filter leaderboard by guild")
            .setAutocomplete(true)
            .setRequired(false),
        )
        .addStringOption((opt) =>
          opt
            .setName("sort")
            .setDescription("Stat to rank players by (default: Overall XP)")
            .setRequired(false)
            .addChoices(
              { name: "Overall XP", value: "xp" },
              { name: "Current Gold", value: "gold" },
              { name: "Mana", value: "mana" },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName("checkin").setDescription("View today's Haribot Daily Check-in and claim +10 XP"),
    ),

  async autocomplete(interaction) {
    const botClient = interaction.client as LuxieBotClient;
    if (!botClient.notion) {
      return interaction.respond([]);
    }

    try {
      const subcommand = interaction.options.getSubcommand(false);
      const focused = interaction.options.getFocused(true);
      const query = focused.value.toLowerCase();

      if (focused.name === "player" || (subcommand === "leaderboard" && focused.name === "guild")) {
        const profiles = await fetchLeaderboard(botClient.notion);
        if (focused.name === "player") {
          const matches = profiles
            .filter(
              (p) =>
                p.name.toLowerCase().includes(query) ||
                p.notionUserNames.some((n) => n.toLowerCase().includes(query)),
            )
            .slice(0, 25)
            .map((p) => ({ name: truncate(p.name, 100), value: p.id }));
          return interaction.respond(matches);
        }

        const guilds = Array.from(new Set(profiles.flatMap((p) => p.guilds))).sort((a, b) =>
          a.localeCompare(b),
        );
        const matches = guilds
          .filter((g) => g.toLowerCase().includes(query))
          .slice(0, 25)
          .map((g) => ({ name: g, value: g }));
        return interaction.respond(matches);
      }

      const quests = await fetchActiveQuests(botClient.notion);

      if (focused.name === "guild") {
        const guilds = Array.from(new Set(quests.map((q) => q.guild))).sort((a, b) =>
          a.localeCompare(b),
        );
        const matches = guilds
          .filter((g) => g.toLowerCase().includes(query))
          .slice(0, 25)
          .map((g) => ({ name: g, value: g }));
        return interaction.respond(matches);
      }

      if (focused.name === "quest") {
        const matches = quests
          .filter((q) => q.title.toLowerCase().includes(query))
          .slice(0, 25)
          .map((q) => ({ name: truncate(q.title, 100), value: q.id }));
        return interaction.respond(matches);
      }

      return interaction.respond([]);
    } catch {
      return interaction.respond([]);
    }
  },

  async execute(interaction) {
    const subcommand = interaction.options.getSubcommand();
    await interaction.deferReply({
      flags: subcommand === "reminders" ? MessageFlags.Ephemeral : undefined,
      withResponse:
        subcommand === "board" || subcommand === "leaderboard" || subcommand === "checkin",
    });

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
      if (subcommand === "board") {
        return await handleBoardSubcommand(interaction, botClient.notion);
      }
      if (subcommand === "details") {
        return await handleDetailsSubcommand(interaction, botClient.notion);
      }
      if (subcommand === "reminders") {
        return await handleRemindersSubcommand(interaction, botClient.notion);
      }
      if (subcommand === "leaderboard") {
        return await handleLeaderboardSubcommand(interaction, botClient.notion);
      }
      if (subcommand === "checkin") {
        return await handleCheckinSubcommand(interaction, botClient.notion);
      }
    } catch (error) {
      console.error("Failed to run /quests:", error);
      return await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          buildErrorContainer(
            "## Notion Error",
            `\`\`\`${truncate(getErrorMessage(error), 1500)}\`\`\``,
          ),
        ],
      });
    }
  },
};

export default command;
