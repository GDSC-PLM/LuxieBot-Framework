import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SeparatorBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
} from "discord.js";
import {
  DAILY_CHECKIN_URL,
  DAILY_CHECKIN_XP,
  HARIBOT_PROFILES_URL,
  HARIBOT_QUESTS_URL,
  daysBetween,
  manilaDate,
  truncate,
  type DailyCheckinEntry,
  type HaribotProfile,
  type HaribotQuest,
  type LeaderboardSort,
} from "./HaribotService";

export const ACCENT_COLOR = 0xfbec5d;
export const REMINDER_COLOR = 0xfbbc04;
export const SUCCESS_COLOR = 0x34a853;
export const ERROR_COLOR = 0xff0000;
export const PAGE_SIZE = 5;
export const LEADERBOARD_PAGE_SIZE = 10;

const DIFFICULTY_EMOJI: Record<string, string> = {
  easy: "🟢",
  mid: "🟡",
  medium: "🟡",
  hard: "🔴",
};

const SORT_LABELS: Record<LeaderboardSort, string> = {
  xp: "Overall XP",
  gold: "Current Gold",
  mana: "Mana",
};

export function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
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

function getDifficultyEmoji(difficulty: string): string | undefined {
  return DIFFICULTY_EMOJI[difficulty.trim().toLowerCase()];
}

function formatDifficulty(difficulty: string): string {
  const emoji = getDifficultyEmoji(difficulty);
  return emoji ? `${emoji} ${difficulty}` : difficulty;
}

function formatBoardGuilds(guilds: string[]): string {
  if (guilds.length <= 1) return guilds[0] ?? "General";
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

function formatExpiration(expiresAt: string | null, today: string): string {
  if (!expiresAt) return "No expiration";
  const diff = daysBetween(today, expiresAt);
  if (diff === 0) return `\`${expiresAt}\` (⏰ Expires today!)`;
  if (diff === 1) return `\`${expiresAt}\` (⏰ Expires tomorrow)`;
  if (diff <= 3) return `\`${expiresAt}\` (⏳ ${diff} days left)`;
  return `\`${expiresAt}\``;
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

function formatPlacement(position: number): string {
  if (position === 1) return "🥇";
  if (position === 2) return "🥈";
  if (position === 3) return "🥉";
  return `**${position}.**`;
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
): number {
  if (customId === `${prefix}_first`) return 0;
  if (customId === `${prefix}_prev`) return Math.max(0, currentPage - 1);
  if (customId === `${prefix}_next`) return Math.min(totalPages - 1, currentPage + 1);
  if (customId === `${prefix}_last`) return totalPages - 1;
  return currentPage;
}

export function buildQuestDetailContainer(
  quest: HaribotQuest,
  includeBackButton = false,
  disabled = false,
): ContainerBuilder {
  const today = manilaDate();
  const metaLines = [
    formatDifficulty(quest.difficulty),
    `🛡️ ${quest.guilds.join(", ")}`,
    formatReward(quest),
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

export function buildQuestBoardContainer(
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

  const header = `[**Haribot Quests**](${HARIBOT_QUESTS_URL})${filterSubtitle}`;
  if (slice.length === 0) {
    return buildInfoContainer(
      header,
      "No approved, unexpired quests match your filters right now.",
    );
  }

  const listBody = slice
    .map((quest) => {
      const diffEmoji = getDifficultyEmoji(quest.difficulty);
      const titleLine = `${diffEmoji ? `${diffEmoji} ` : ""}**[${quest.title}](${quest.url})**`;
      return [
        titleLine,
        `-# 🛡️ ${formatBoardGuilds(quest.guilds)}`,
        `-# **${formatReward(quest)}**`,
        `-# ${formatBoardExpiration(quest.expiresAt, today)}`,
      ].join("\n");
    })
    .join("\n\n");

  const container = buildInfoContainer(header, truncate(listBody, 3500));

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

export function buildLeaderboardContainer(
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
  const header = `[**Leaderboards**](${HARIBOT_PROFILES_URL})\n*${metaParts.join(" | ")}*`;

  if (slice.length === 0) {
    return buildInfoContainer(header, "No user profiles match your filters right now.");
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

  const container = buildInfoContainer(header, truncate(listBody, 3500));

  if (totalPages > 1) {
    container.addActionRowComponents(
      buildPaginationRow("leaderboard", safePage, totalPages, disabled),
    );
  }

  return container;
}

export function buildCheckinContainer(entry: DailyCheckinEntry, disabled = false): ContainerBuilder {
  const label = entry.checkedInCount === 1 ? "1 player" : `${entry.checkedInCount} players`;

  const container = buildInfoContainer(
    "## Daily Check-in",
    [
      `📅 **Date:** \`${entry.date}\``,
      `🔋 **Reward:** **+${DAILY_CHECKIN_XP} XP**`,
      `👥 **Checked in today:** ${label}`,
      "",
      `Claim your daily check-in below using your linked Notion account, or open [Daily Check-in in Notion](${entry.url}).`,
    ].join("\n"),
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

export function buildRemindersContainer(
  expiringQuests: HaribotQuest[],
  withinDays: number,
  today = manilaDate(),
): ContainerBuilder {
  const lines = expiringQuests.slice(0, 10).map((quest) => {
    const diff = quest.expiresAt ? daysBetween(today, quest.expiresAt) : withinDays;
    const urgency =
      diff === 0 ? "Expires today!" : diff === 1 ? "Expires tomorrow!" : `Expires in ${diff} days`;
    return `| **[${quest.title}](${quest.url})** — ${urgency} (\`${quest.expiresAt}\`)\n  Guild: \`${quest.guilds.join(", ")}\` | Reward: **${formatReward(quest)}**`;
  });

  return buildInfoContainer(
    `## ⏰ HARIQUESTS — Expiring Soon (Next ${withinDays} Day${withinDays === 1 ? "" : "s"})`,
    lines.join("\n\n"),
    REMINDER_COLOR,
  );
}
