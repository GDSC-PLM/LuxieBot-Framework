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
  ACCENT_COLOR,
  REMINDER_COLOR,
  SUCCESS_COLOR,
  buildErrorContainer,
  buildInfoContainer,
  buildPaginationRow,
  getTotalPages,
} from "@/utils/discordV2";
import { daysBetween, manilaDate, truncate } from "@/utils/format";
import {
  DAILY_CHECKIN_URL,
  DAILY_CHECKIN_XP,
  HARIBOT_PROFILES_URL,
  HARIBOT_QUESTS_URL,
  isQuestExpired,
  type DailyCheckinEntry,
  type DailyCheckinResult,
  type HaribotProfile,
  type HaribotQuest,
  type LeaderboardSort,
} from "./HaribotService";

export const PAGE_SIZE = 5;
export const LEADERBOARD_PAGE_SIZE = 10;

export const HARIBOT_CUSTOM_IDS = {
  boardPagination: "quests",
  boardSelect: "quests_select",
  boardBack: "quests_back",
  boardToggleClaimed: "quests_toggle_claimed",
  boardToggleExpired: "quests_toggle_expired",
  leaderboardPagination: "leaderboard",
  checkinPrefix: "quests_checkin",
  checkin: (entryId: string) => `quests_checkin:${entryId}`,
} as const;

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

function formatBoardExpiration(quest: HaribotQuest, today: string, now: number): string {
  if (!quest.expiresAt) return "⏳ No expiration";
  if (isQuestExpired(quest, now, today)) return `⌛ Expired (${quest.expiresAt})`;
  const diff = daysBetween(today, quest.expiresAt);
  if (diff === 0) return "⏰ Expires today";
  if (diff === 1) return "⏰ Expires tomorrow";
  if (diff <= 3) return `⏳ ${diff}d left`;
  return `⏳ ${quest.expiresAt}`;
}

function formatExpiration(quest: HaribotQuest, today: string, now: number): string {
  if (!quest.expiresAt) return "No expiration";
  if (isQuestExpired(quest, now, today)) return `\`${quest.expiresAt}\` (⌛ Expired)`;
  const diff = daysBetween(today, quest.expiresAt);
  if (diff === 0) return `\`${quest.expiresAt}\` (⏰ Expires today!)`;
  if (diff === 1) return `\`${quest.expiresAt}\` (⏰ Expires tomorrow)`;
  if (diff <= 3) return `\`${quest.expiresAt}\` (⏳ ${diff} days left)`;
  return `\`${quest.expiresAt}\``;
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

export function buildQuestDetailContainer(
  quest: HaribotQuest,
  includeBackButton = false,
  disabled = false,
): ContainerBuilder {
  const now = Date.now();
  const today = manilaDate(new Date(now));
  const metaLines = [
    formatDifficulty(quest.difficulty),
    `🛡️ ${quest.guilds.join(", ")}`,
    formatReward(quest),
    `⏳ ${formatExpiration(quest, today, now)}`,
  ].join("\n");

  const buttons: ButtonBuilder[] = [
    new ButtonBuilder().setLabel("Notion").setStyle(ButtonStyle.Link).setURL(quest.url),
  ];

  if (includeBackButton) {
    buttons.unshift(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.boardBack)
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

function buildBoardToggleRow(
  options: {
    canToggleClaimed?: boolean;
    hideClaimed?: boolean;
    canToggleExpired?: boolean;
    showExpired?: boolean;
  },
  disabled = false,
): ActionRowBuilder<ButtonBuilder> | null {
  const buttons: ButtonBuilder[] = [];

  if (options.canToggleClaimed) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.boardToggleClaimed)
        .setLabel(options.hideClaimed ? "Show Claimed Quests" : "Hide Claimed Quests")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
    );
  }

  if (options.canToggleExpired) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.boardToggleExpired)
        .setLabel(options.showExpired ? "Show Active Quests" : "Show Expired Quests")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
    );
  }

  if (buttons.length === 0) return null;
  return new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons);
}

export function buildQuestBoardContainer(
  quests: HaribotQuest[],
  page: number,
  filters: {
    guild?: string | null;
    difficulty?: string | null;
    hiddenFor?: string | null;
    canToggleClaimed?: boolean;
    hideClaimed?: boolean;
    canToggleExpired?: boolean;
    showExpired?: boolean;
  },
  disabled = false,
): ContainerBuilder {
  const totalPages = getTotalPages(quests.length, PAGE_SIZE);
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const slice = quests.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const now = Date.now();
  const today = manilaDate(new Date(now));

  const filterLabels: string[] = [];
  if (filters.showExpired) filterLabels.push("**Expired Quests**");
  if (filters.guild) filterLabels.push(`Guild: **${filters.guild}**`);
  if (filters.difficulty) filterLabels.push(`Difficulty: **${filters.difficulty}**`);
  if (filters.hiddenFor) filterLabels.push(`Hiding claimed for **${filters.hiddenFor}**`);
  const filterSubtitle = filterLabels.length ? `\n*${filterLabels.join(" | ")}*` : "";

  const toggleRow = buildBoardToggleRow(filters, disabled);
  const header = `[**Haribot Quests**](${HARIBOT_QUESTS_URL})${filterSubtitle}`;
  if (slice.length === 0) {
    const emptyContainer = buildInfoContainer(
      header,
      filters.showExpired
        ? "No expired quests match your filters right now."
        : "No active quests match your filters right now.",
    );
    if (toggleRow) {
      emptyContainer.addActionRowComponents(toggleRow);
    }
    return emptyContainer;
  }

  const listBody = slice
    .map((quest) => {
      const diffEmoji = getDifficultyEmoji(quest.difficulty);
      const titleLine = `${diffEmoji ? `${diffEmoji} ` : ""}**[${quest.title}](${quest.url})**`;
      return [
        titleLine,
        `-# 🛡️ ${formatBoardGuilds(quest.guilds)}`,
        `-# **${formatReward(quest)}**`,
        `-# ${formatBoardExpiration(quest, today, now)}`,
      ].join("\n");
    })
    .join("\n\n");

  const container = buildInfoContainer(header, truncate(listBody, 3500));

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(HARIBOT_CUSTOM_IDS.boardSelect)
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
    container.addActionRowComponents(
      buildPaginationRow(HARIBOT_CUSTOM_IDS.boardPagination, safePage, totalPages, disabled),
    );
  }

  if (toggleRow) {
    container.addActionRowComponents(toggleRow);
  }

  return container;
}

export function buildLeaderboardContainer(
  profiles: HaribotProfile[],
  page: number,
  options: { guild?: string | null; sort: LeaderboardSort },
  disabled = false,
): ContainerBuilder {
  const totalPages = getTotalPages(profiles.length, LEADERBOARD_PAGE_SIZE);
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
      const guildTag = profile.guilds.length > 0 ? ` | ${profile.guilds.join(", ")}` : "";
      return [
        `${formatPlacement(position)} **[${profile.name}](${profile.url})**${guildTag}`,
        `-# ** 🔋 ${profile.xp.toLocaleString()} XP** | 🪙 ${profile.gold.toLocaleString()} Gold | 🔮 ${profile.mana.toLocaleString()} Mana`,
      ].join("\n");
    })
    .join("\n\n");

  const container = buildInfoContainer(header, truncate(listBody, 3500));

  if (totalPages > 1) {
    container.addActionRowComponents(
      buildPaginationRow(HARIBOT_CUSTOM_IDS.leaderboardPagination, safePage, totalPages, disabled),
    );
  }

  return container;
}

export function buildCheckinContainer(
  entry: DailyCheckinEntry,
  disabled = false,
): ContainerBuilder {
  const label = entry.checkedInCount === 1 ? "1 player" : `${entry.checkedInCount} players`;

  const container = buildInfoContainer(
    `## Daily Check-in (${entry.date})`,
    [
      `🔋 **Reward:** **+${DAILY_CHECKIN_XP} XP**`,
      `👥 **Checked in today:** ${label}`,
      "",
      `Claim your daily check-in below using your linked Notion account, or open [Daily Check-in in Notion](${entry.url}).`,
    ].join("\n"),
  );

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(HARIBOT_CUSTOM_IDS.checkin(entry.id))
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

export function buildQuestNotFoundContainer(query: string): ContainerBuilder {
  return buildErrorContainer(
    "## Quest Not Found",
    `Could not find an active quest matching \`${query}\`. Try \`/quests board\` to browse active quests.`,
  );
}

export function buildRemindersPermissionErrorContainer(): ContainerBuilder {
  return buildErrorContainer(
    "## Permission Required",
    "You need `Manage Messages` or `Manage Server` permissions to post quest reminders.",
  );
}

export function buildInvalidChannelContainer(): ContainerBuilder {
  return buildErrorContainer("## Invalid Channel", "Please choose a text or announcement channel.");
}

export function buildRemindersSummaryContainer(
  count: number,
  withinDays: number,
  channelId: string,
): ContainerBuilder {
  const summary =
    count > 0
      ? `Posted reminders for **${count}** quest${count === 1 ? "" : "s"} expiring within **${withinDays}** day${withinDays === 1 ? "" : "s"} to <#${channelId}>.`
      : `No quests are expiring within the next **${withinDays}** day${withinDays === 1 ? "" : "s"}.`;

  return buildInfoContainer("## Quest Reminders", summary);
}

export function buildNoDailyCheckinContainer(today: string): ContainerBuilder {
  return buildInfoContainer(
    "## No Daily Check-in Open",
    `No check-in entry exists for \`${today}\` (UTC+8) yet. Once Notion creates today's row, run \`/quests checkin\` again or open [Daily Check-in](${DAILY_CHECKIN_URL}).`,
    REMINDER_COLOR,
  );
}

export function buildNotionNotLinkedContainer(): ContainerBuilder {
  return buildErrorContainer(
    "## Notion Account Not Linked",
    "Your Discord account isn't linked to a Notion account yet. Run `/login` first.",
  );
}

export function buildCheckinResultContainer(result: DailyCheckinResult): ContainerBuilder {
  if (result.status === "profile_not_found") {
    return buildErrorContainer(
      "## Haribot Profile Not Found",
      `Your linked Notion account doesn't have a matching row in [Haribot Quests Profiles](${HARIBOT_PROFILES_URL}).`,
    );
  }

  if (result.status === "already_checked_in") {
    return buildInfoContainer(
      "## Already Checked In",
      `**${result.profileName}** has already checked in today! Check back tomorrow (UTC+8) or view [today's entry in Notion](${result.url}).`,
      REMINDER_COLOR,
    );
  }

  return buildInfoContainer(
    "## Daily Check-in Complete!",
    [
      `Welcome back, **${result.profileName}**!`,
      `🔋 **XP Awarded:** +${DAILY_CHECKIN_XP} XP`,
      `⭐ **Overall XP:** \`${result.previousXp}\` → \`${result.newXp}\``,
      `👥 **Checked in today:** ${result.totalCheckedIn}`,
    ].join("\n"),
    SUCCESS_COLOR,
  );
}
