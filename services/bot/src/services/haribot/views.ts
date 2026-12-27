import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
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
  COMPANION_INITIAL_FOOD_LEVEL,
  DAILY_CHECKIN_URL,
  DAILY_CHECKIN_XP,
  HARIBOT_BADGES_URL,
  HARIBOT_PROFILES_URL,
  HARIBOT_QUESTS_URL,
  HARIBOT_SHOP_URL,
  getCompanionFeedingCost,
  getCompanionRarity,
  isBadgeClaimedByUser,
  isQuestExpired,
  isShopItemBoughtByUser,
  isShopItemCompanion,
  isShopItemOutOfStock,
  type BadgeClaimResult,
  type BadgeViewMode,
  type DailyCheckinEntry,
  type DailyCheckinResult,
  type HaribotBadge,
  type HaribotProfile,
  type HaribotQuest,
  type HaribotShopItem,
  type LeaderboardSort,
  type ShopCategory,
  type ShopPurchaseResult,
  type ShopViewMode,
} from "./HaribotService";

export const PAGE_SIZE = 5;
export const LEADERBOARD_PAGE_SIZE = 10;
export const BADGES_PAGE_SIZE = 5;
export const SHOP_PAGE_SIZE = 5;

export const HARIBOT_CUSTOM_IDS = {
  boardPagination: "quests",
  boardSelect: "quests_select",
  boardBack: "quests_back",
  boardToggleClaimed: "quests_toggle_claimed",
  boardToggleExpired: "quests_toggle_expired",
  leaderboardPagination: "leaderboard",
  checkinPrefix: "quests_checkin",
  checkin: (entryId: string) => `quests_checkin:${entryId}`,
  badgesPagination: "badges",
  badgesSelect: "badges_select",
  badgesBack: "badges_back",
  badgesToggleView: "badges_toggle_view",
  badgesClaim: "badges_claim",
  shopPagination: "shop",
  shopSelect: "shop_select",
  shopBack: "shop_back",
  shopToggleView: "shop_toggle_view",
  shopToggleCategory: "shop_toggle_category",
  shopBuy: "shop_buy",
} as const;

const DIFFICULTY_EMOJI: Record<string, string> = {
  easy: "🟢",
  mid: "🟡",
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
  if (!quest.expiresAt) return "⏳ No expiration";
  if (isQuestExpired(quest, now, today)) return `⌛ Expired (${quest.expiresAt})`;
  const diff = daysBetween(today, quest.expiresAt);
  if (diff === 0) return `⏰ \`${quest.expiresAt}\` (Expires today!)`;
  if (diff === 1) return `⏰ \`${quest.expiresAt}\` (Expires tomorrow)`;
  if (diff <= 3) return `⏳ \`${quest.expiresAt}\` (${diff} days left)`;
  return `⏳ ${quest.expiresAt}`;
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
  return `${position}`;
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
    formatExpiration(quest, today, now),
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
        .setLabel(options.hideClaimed ? "Show Claimed" : "Show Available")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
    );
  }

  if (options.canToggleExpired) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.boardToggleExpired)
        .setLabel(options.showExpired ? "Show Active" : "Show Expired")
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
  if (filters.hiddenFor) filterLabels.push(`Hiding claimed for ${filters.hiddenFor}`);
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
        `-# ** 🔋 ${profile.xp.toLocaleString()} XP** | 💰 ${profile.gold.toLocaleString()} Gold | 🔮 ${profile.mana.toLocaleString()} Mana`,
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
  const container = buildInfoContainer(
    `## Daily Check-in (${entry.date})`,
    [
      `🔋 +${DAILY_CHECKIN_XP} XP!`,
      `👥 ${entry.checkedInCount} checked in today`,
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
    `## Hariquests: Expiring Soon (Next ${withinDays} Day${withinDays === 1 ? "" : "s"})`,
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
      `**${result.profileName}** has already checked in today! Check back in again tomorrow (UTC+8).`,
      REMINDER_COLOR,
    );
  }

  return buildInfoContainer(
    "## Daily Check-in Complete!",
    [
      `Welcome back, **${result.profileName}**!`,
      "",
      `🔋 **Overall XP:** ${result.previousXp} → ${result.newXp}`,
      `👥 **Checked in today:** ${result.totalCheckedIn}`,
    ].join("\n"),
    SUCCESS_COLOR,
  );
}

export type BadgeClaimEligibility =
  | "eligible"
  | "claimed"
  | "insufficient_mana"
  | "unlinked"
  | "profile_not_found"
  | "duplicate_profiles"
  | "invalid_cost";

function formatBadgeCost(badge: Pick<HaribotBadge, "amountText" | "deductible">): string {
  if (badge.deductible !== null) {
    return `🔮 ${badge.deductible.toLocaleString()} Mana`;
  }
  return badge.amountText;
}

function isValidHttpUrl(url: string | null | undefined): url is string {
  return Boolean(url && /^https?:\/\//i.test(url));
}

export function resolveBadgeClaimEligibility(
  badge: HaribotBadge,
  options: {
    hasLinkedAccount: boolean;
    profile?: HaribotProfile | null;
    notionUserId?: string | null;
    hasDuplicateProfiles?: boolean;
  },
): BadgeClaimEligibility {
  if (!options.hasLinkedAccount) return "unlinked";
  if (options.hasDuplicateProfiles) return "duplicate_profiles";
  if (!options.profile) return "profile_not_found";
  if (isBadgeClaimedByUser(badge, options.notionUserId, options.profile)) return "claimed";
  if (badge.deductible === null || badge.deductible < 0) return "invalid_cost";
  if (options.profile.mana < badge.deductible) return "insufficient_mana";
  return "eligible";
}

function buildBadgeToggleRow(
  mode: BadgeViewMode,
  disabled = false,
): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(HARIBOT_CUSTOM_IDS.badgesToggleView)
      .setLabel(mode === "claimed" ? "Show Available" : "Show Claimed")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );
}

export function buildBadgeCatalogContainer(
  badges: HaribotBadge[],
  page: number,
  options: {
    mode: BadgeViewMode;
    linkedDisplayName?: string | null;
    notionUserId?: string | null;
    profile?: HaribotProfile | null;
    hasDuplicateProfiles?: boolean;
    canToggleView?: boolean;
  },
  disabled = false,
): ContainerBuilder {
  const totalPages = getTotalPages(badges.length, BADGES_PAGE_SIZE);
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const slice = badges.slice(safePage * BADGES_PAGE_SIZE, (safePage + 1) * BADGES_PAGE_SIZE);

  const metaParts: string[] = [];
  if (options.linkedDisplayName) {
    metaParts.push(`${options.linkedDisplayName}`);
  }
  if (options.profile) {
    metaParts.push(`you have 🔮 **${options.profile.mana.toLocaleString()} Mana**`);
  } else if (options.hasDuplicateProfiles) {
    metaParts.push("Duplicate profiles found, contact a guildmaster");
  }
  const subtitle = metaParts.length ? `\n*${metaParts.join(", ")}*` : "";
  const header = `[**Haribot Badges**](${HARIBOT_BADGES_URL})${subtitle}`;

  const toggleRow = options.canToggleView ? buildBadgeToggleRow(options.mode, disabled) : null;

  if (slice.length === 0) {
    const emptyMessage =
      options.mode === "available"
        ? "You have claimed all available badges!"
        : options.mode === "claimed"
          ? "You haven't claimed any badges yet."
          : "No badges are available right now.";
    const emptyContainer = buildInfoContainer(header, emptyMessage);
    if (toggleRow) {
      emptyContainer.addActionRowComponents(toggleRow);
    }
    return emptyContainer;
  }

  const listBody = slice
    .map((badge) => {
      let statusEmoji = "";
      if (options.profile && !options.hasDuplicateProfiles) {
        if (isBadgeClaimedByUser(badge, options.notionUserId, options.profile)) {
          statusEmoji = "🏅 ";
        } else if (badge.deductible !== null && badge.deductible >= 0) {
          statusEmoji = badge.deductible <= options.profile.mana ? "🔓 " : "🔒 ";
        }
      }

      const claimedCount = badge.claimedByIds.length;
      return [
        `${statusEmoji}**[${badge.title}](${badge.url})**`,
        `-# **${formatBadgeCost(badge)}**`,
        `-# 👥 ${claimedCount} claimed`,
      ].join("\n");
    })
    .join("\n\n");

  const container = buildInfoContainer(header, truncate(listBody, 3500));

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(HARIBOT_CUSTOM_IDS.badgesSelect)
    .setPlaceholder("Inspect a badge")
    .setDisabled(disabled)
    .addOptions(
      slice.map((badge) =>
        new StringSelectMenuOptionBuilder().setLabel(truncate(badge.title, 100)).setValue(badge.id),
      ),
    );

  container.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu),
  );

  if (totalPages > 1) {
    container.addActionRowComponents(
      buildPaginationRow(HARIBOT_CUSTOM_IDS.badgesPagination, safePage, totalPages, disabled),
    );
  }

  if (toggleRow) {
    container.addActionRowComponents(toggleRow);
  }

  return container;
}

export function buildBadgeDetailContainer(
  badge: HaribotBadge,
  options: {
    artworkUrl?: string | null;
    eligibility: BadgeClaimEligibility;
    currentMana?: number | null;
    includeBackButton?: boolean;
  },
  disabled = false,
): ContainerBuilder {
  const claimedCount = badge.claimedByIds.length;
  const metaLines: string[] = [`${formatBadgeCost(badge)}`];
  metaLines.push(`👥 ${claimedCount} claimed`);

  switch (options.eligibility) {
    case "eligible": {
      const currentMana = options.currentMana ?? 0;
      const afterMana = badge.deductible !== null ? currentMana - badge.deductible : currentMana;
      metaLines.push(
        `🔓 Ready to claim (Your Mana: ${currentMana.toLocaleString()} → ${afterMana.toLocaleString()})`,
      );
      break;
    }
    case "claimed":
      metaLines.push("🏅 You have already claimed this badge.");
      break;
    case "insufficient_mana": {
      const currentMana = options.currentMana ?? 0;
      const required = badge.deductible ?? 0;
      const shortfall = Math.max(0, required - currentMana);
      metaLines.push(
        `🔒 Insufficient Mana (have ${currentMana.toLocaleString()}, need ${shortfall.toLocaleString()} more).`,
      );
      break;
    }
    case "unlinked":
      metaLines.push("ℹ️ `/login` to link your Notion account and claim badges.");
      break;
    case "profile_not_found":
      metaLines.push(
        `⚠️ No matching row found in [Haribot Quests Profiles](${HARIBOT_PROFILES_URL}).`,
      );
      break;
    case "duplicate_profiles":
      metaLines.push(
        "⚠️ Duplicate profiles found for your Notion account. Contact a guildmaster before claiming.",
      );
      break;
    case "invalid_cost":
      metaLines.push("⚠️ This badge has an invalid Mana cost in Notion.");
      break;
  }

  const buttons: ButtonBuilder[] = [];
  if (options.includeBackButton) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.badgesBack)
        .setLabel("◀")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
    );
  }

  if (options.eligibility === "eligible") {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.badgesClaim)
        .setLabel("Claim Badge")
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
    );
  } else if (options.eligibility === "claimed") {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.badgesClaim)
        .setLabel("Claimed")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
    );
  } else if (options.eligibility === "insufficient_mana") {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.badgesClaim)
        .setLabel("Insufficient Mana")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
    );
  }

  buttons.push(new ButtonBuilder().setLabel("Notion").setStyle(ButtonStyle.Link).setURL(badge.url));

  const container = new ContainerBuilder()
    .setAccentColor(options.eligibility === "claimed" ? SUCCESS_COLOR : ACCENT_COLOR)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${badge.title}`));

  if (isValidHttpUrl(options.artworkUrl)) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(options.artworkUrl)
          .setDescription(truncate(badge.title, 100)),
      ),
    );
  }

  container
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(metaLines.join("\n")))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons));

  return container;
}

export function buildBadgeClaimResultContainer(
  result: BadgeClaimResult,
  options?: { discordUserId?: string; artworkUrl?: string | null },
): ContainerBuilder {
  switch (result.status) {
    case "profile_not_found":
      return buildErrorContainer(
        "## Haribot Profile Not Found",
        `Your linked Notion account doesn't have a matching row in [Haribot Quests Profiles](${HARIBOT_PROFILES_URL}).`,
      );
    case "duplicate_profiles":
      return buildErrorContainer(
        "## Duplicate Haribot Profiles Found",
        `Found **${result.count}** profiles linked to your Notion account. Please contact a guildmaster to resolve duplicate profiles before claiming badges.`,
      );
    case "already_claimed":
      return buildInfoContainer(
        "## Already Claimed",
        `**${result.profileName}** has already claimed **[${result.badge.title}](${result.badge.url})**.`,
        REMINDER_COLOR,
      );
    case "insufficient_mana": {
      const shortfall = Math.max(0, result.requiredMana - result.currentMana);
      return buildErrorContainer(
        "## Insufficient Mana",
        [
          `**${result.profileName}** does not have enough Mana to claim **[${result.badge.title}](${result.badge.url})**.`,
          `🔮 **Required:** \`${result.requiredMana.toLocaleString()}\` Mana`,
          `🔮 **Current:** \`${result.currentMana.toLocaleString()}\` Mana (need \`${shortfall.toLocaleString()}\` more)`,
        ].join("\n"),
      );
    }
    case "invalid_cost":
      return buildErrorContainer(
        "## Badge Unavailable",
        `**[${result.badge.title}](${result.badge.url})** has an invalid Mana cost configured in Notion. Please contact a guildmaster.`,
      );
    case "ok": {
      const claimant = options?.discordUserId
        ? `<@${options.discordUserId}> (**${result.profileName}**)`
        : `**${result.profileName}**`;
      const container = new ContainerBuilder()
        .setAccentColor(SUCCESS_COLOR)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent("## 🏅 Badge Claimed!"));

      if (isValidHttpUrl(options?.artworkUrl)) {
        container.addMediaGalleryComponents(
          new MediaGalleryBuilder().addItems(
            new MediaGalleryItemBuilder()
              .setURL(options.artworkUrl)
              .setDescription(truncate(result.badge.title, 100)),
          ),
        );
      }

      container
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            [
              `${claimant} claimed **[${result.badge.title}](${result.badge.url})**!`,
              `🧾 ${result.deductedMana.toLocaleString()} Mana spent`,
              `🔮 You now have ${result.previousMana.toLocaleString()} → ${result.remainingMana.toLocaleString()} Mana`,
            ].join("\n"),
          ),
        );

      return container;
    }
  }
}

export type ShopPurchaseEligibility =
  | "eligible"
  | "bought"
  | "out_of_stock"
  | "insufficient_gold"
  | "unlinked"
  | "profile_not_found"
  | "duplicate_profiles"
  | "invalid_cost";

function formatShopCost(item: Pick<HaribotShopItem, "amountText" | "deductible">): string {
  if (item.deductible !== null) {
    return `💰 ${item.deductible.toLocaleString()} Gold`;
  }
  return item.amountText;
}

function formatShopTags(item: Pick<HaribotShopItem, "itemTypes">): string {
  return item.itemTypes.filter((t) => t.trim().toLowerCase() !== "out of stock").join(", ");
}

export function resolveShopPurchaseEligibility(
  item: HaribotShopItem,
  options: {
    hasLinkedAccount: boolean;
    profile?: HaribotProfile | null;
    notionUserId?: string | null;
    hasDuplicateProfiles?: boolean;
  },
): ShopPurchaseEligibility {
  if (!options.hasLinkedAccount) return "unlinked";
  if (options.hasDuplicateProfiles) return "duplicate_profiles";
  if (!options.profile) return "profile_not_found";
  if (
    !isShopItemCompanion(item) &&
    isShopItemBoughtByUser(item, options.notionUserId, options.profile)
  ) {
    return "bought";
  }
  if (isShopItemOutOfStock(item)) return "out_of_stock";
  if (item.deductible === null || item.deductible < 0) return "invalid_cost";
  if (options.profile.gold < item.deductible) return "insufficient_gold";
  return "eligible";
}

function buildShopToggleRow(
  options: {
    mode: ShopViewMode;
    category: ShopCategory;
    canToggleView?: boolean;
  },
  disabled = false,
): ActionRowBuilder<ButtonBuilder> {
  const buttons: ButtonBuilder[] = [
    new ButtonBuilder()
      .setCustomId(HARIBOT_CUSTOM_IDS.shopToggleCategory)
      .setLabel(options.category === "companions" ? "Show Merch" : "Show Companions")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  ];

  if (options.canToggleView) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.shopToggleView)
        .setLabel(options.mode === "bought" ? "Show Available" : "Show Bought")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
    );
  }

  return new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons);
}

export function buildShopCatalogContainer(
  items: HaribotShopItem[],
  page: number,
  options: {
    mode: ShopViewMode;
    category?: ShopCategory;
    linkedDisplayName?: string | null;
    notionUserId?: string | null;
    profile?: HaribotProfile | null;
    hasDuplicateProfiles?: boolean;
    canToggleView?: boolean;
  },
  disabled = false,
): ContainerBuilder {
  const category = options.category ?? "merch";
  const totalPages = getTotalPages(items.length, SHOP_PAGE_SIZE);
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const slice = items.slice(safePage * SHOP_PAGE_SIZE, (safePage + 1) * SHOP_PAGE_SIZE);

  const metaParts: string[] = [];
  if (options.linkedDisplayName) {
    metaParts.push(`${options.linkedDisplayName}`);
  }
  if (options.profile) {
    metaParts.push(`you have 💰 **${options.profile.gold.toLocaleString()} Gold**`);
  } else if (options.hasDuplicateProfiles) {
    metaParts.push("Duplicate profiles found, contact a guildmaster");
  }
  const subtitle = metaParts.length ? `\n*${metaParts.join(", ")}*` : "";
  const title = category === "companions" ? "Fundyboo Companion Shop" : "Fundyboo Shop";
  const header = `[**${title}**](${HARIBOT_SHOP_URL})${subtitle}`;

  const toggleRow = buildShopToggleRow(
    { mode: options.mode, category, canToggleView: options.canToggleView },
    disabled,
  );

  if (slice.length === 0) {
    const emptyMessage =
      category === "companions"
        ? options.mode === "bought"
          ? "You haven't adopted any companions yet."
          : "No companions are available right now."
        : options.mode === "available"
          ? "No items are available to buy right now."
          : options.mode === "bought"
            ? "You haven't bought any shop items yet."
            : "No shop items are available right now.";
    const emptyContainer = buildInfoContainer(header, emptyMessage);
    emptyContainer.addActionRowComponents(toggleRow);
    return emptyContainer;
  }

  const listBody = slice
    .map((item) => {
      const isCompanion = isShopItemCompanion(item);
      const outOfStock = isShopItemOutOfStock(item);
      let statusEmoji = "";
      if (options.profile && !options.hasDuplicateProfiles) {
        if (!isCompanion && isShopItemBoughtByUser(item, options.notionUserId, options.profile)) {
          statusEmoji = "🛍️ ";
        } else if (outOfStock) {
          statusEmoji = "🚫 ";
        } else if (item.deductible !== null && item.deductible >= 0) {
          statusEmoji = item.deductible <= options.profile.gold ? "🔓 " : "🔒 ";
        }
      } else if (outOfStock) {
        statusEmoji = "🚫 ";
      }

      const lines = [
        `${statusEmoji}**[${item.title}](${item.url})**`,
        `-# ${formatShopCost(item)}`,
      ];
      if (isCompanion) {
        lines.push(`-# 🏷️ ${getCompanionRarity(item)}`);
      }
      const stockSuffix = outOfStock
        ? "🚫 Out of Stock"
        : item.stock !== null
          ? `📦 ${item.stock.toLocaleString()} left`
          : "";
      if (stockSuffix) {
        lines.push(`-# ${stockSuffix}`);
      }
      lines.push(`-# 👥 ${item.boughtByIds.length} bought`);
      return lines.join("\n");
    })
    .join("\n\n");

  const container = buildInfoContainer(header, truncate(listBody, 3500));

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(HARIBOT_CUSTOM_IDS.shopSelect)
    .setPlaceholder(category === "companions" ? "Inspect a companion" : "Inspect an item")
    .setDisabled(disabled)
    .addOptions(
      slice.map((item) =>
        new StringSelectMenuOptionBuilder().setLabel(truncate(item.title, 100)).setValue(item.id),
      ),
    );

  container.addActionRowComponents(
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu),
  );

  if (totalPages > 1) {
    container.addActionRowComponents(
      buildPaginationRow(HARIBOT_CUSTOM_IDS.shopPagination, safePage, totalPages, disabled),
    );
  }

  container.addActionRowComponents(toggleRow);

  return container;
}

export function buildShopDetailContainer(
  item: HaribotShopItem,
  options: {
    artworkUrl?: string | null;
    eligibility: ShopPurchaseEligibility;
    currentGold?: number | null;
    includeBackButton?: boolean;
    alreadyOwned?: boolean;
  },
  disabled = false,
): ContainerBuilder {
  const isCompanion = isShopItemCompanion(item);
  const tags = formatShopTags(item);
  const outOfStock = isShopItemOutOfStock(item);
  const metaLines: string[] = [`${formatShopCost(item)}`];
  if (tags) metaLines.push(`🏷️ ${tags}`);
  if (isCompanion) {
    const feedingCost = getCompanionFeedingCost(getCompanionRarity(item));
    metaLines.push(`🍖 ${feedingCost.toLocaleString()} Gold`);
  }
  metaLines.push(
    outOfStock
      ? "📦 Out of stock"
      : item.stock !== null
        ? `📦 ${item.stock.toLocaleString()} in stock`
        : "📦 Unlimited stock",
  );
  metaLines.push(`👥 ${item.boughtByIds.length} bought`);

  if (isCompanion && options.alreadyOwned) {
    metaLines.push("🐾 You already own this companion");
  }

  switch (options.eligibility) {
    case "eligible": {
      const currentGold = options.currentGold ?? 0;
      const afterGold = item.deductible !== null ? currentGold - item.deductible : currentGold;
      metaLines.push(
        `🔓 Ready to ${isCompanion ? "adopt" : "buy"} (Your Gold: ${currentGold.toLocaleString()} → ${afterGold.toLocaleString()})`,
      );
      break;
    }
    case "bought":
      metaLines.push("🛍️ You have already bought this item.");
      break;
    case "out_of_stock":
      metaLines.push(`🚫 This ${isCompanion ? "companion" : "item"} is currently out of stock.`);
      break;
    case "insufficient_gold": {
      const currentGold = options.currentGold ?? 0;
      const required = item.deductible ?? 0;
      const shortfall = Math.max(0, required - currentGold);
      metaLines.push(
        `🔒 Insufficient Gold (have ${currentGold.toLocaleString()}, need ${shortfall.toLocaleString()} more).`,
      );
      break;
    }
    case "unlinked":
      metaLines.push("ℹ️ `/login` to link your Notion account and buy items.");
      break;
    case "profile_not_found":
      metaLines.push(
        `⚠️ No matching row found in [Haribot Quests Profiles](${HARIBOT_PROFILES_URL}).`,
      );
      break;
    case "duplicate_profiles":
      metaLines.push(
        "⚠️ Duplicate profiles found for your Notion account. Contact a guildmaster before buying.",
      );
      break;
    case "invalid_cost":
      metaLines.push(
        `⚠️ This ${isCompanion ? "companion" : "item"} has an invalid Gold cost in Notion.`,
      );
      break;
  }

  const buttons: ButtonBuilder[] = [];
  if (options.includeBackButton) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.shopBack)
        .setLabel("◀")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled),
    );
  }

  if (options.eligibility === "eligible") {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.shopBuy)
        .setLabel(isCompanion ? "Buy Companion" : "Buy Item")
        .setStyle(ButtonStyle.Success)
        .setDisabled(disabled),
    );
  } else if (options.eligibility === "bought") {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.shopBuy)
        .setLabel("Bought")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
    );
  } else if (options.eligibility === "out_of_stock") {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.shopBuy)
        .setLabel("Out of Stock")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
    );
  } else if (options.eligibility === "insufficient_gold") {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(HARIBOT_CUSTOM_IDS.shopBuy)
        .setLabel("Insufficient Gold")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
    );
  }

  buttons.push(new ButtonBuilder().setLabel("Notion").setStyle(ButtonStyle.Link).setURL(item.url));

  const container = new ContainerBuilder()
    .setAccentColor(options.eligibility === "bought" ? SUCCESS_COLOR : ACCENT_COLOR)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${item.title}`));

  if (isValidHttpUrl(options.artworkUrl)) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(options.artworkUrl)
          .setDescription(truncate(item.title, 100)),
      ),
    );
  }

  container
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(metaLines.join("\n")))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons));

  return container;
}

export function buildShopPurchaseResultContainer(
  result: ShopPurchaseResult,
  options?: { discordUserId?: string; artworkUrl?: string | null },
): ContainerBuilder {
  switch (result.status) {
    case "profile_not_found":
      return buildErrorContainer(
        "## Haribot Profile Not Found",
        `Your linked Notion account doesn't have a matching row in [Haribot Quests Profiles](${HARIBOT_PROFILES_URL}).`,
      );
    case "duplicate_profiles":
      return buildErrorContainer(
        "## Duplicate Haribot Profiles Found",
        `Found **${result.count}** profiles linked to your Notion account. Please contact a guildmaster to resolve duplicate profiles before buying items.`,
      );
    case "already_bought":
      return buildInfoContainer(
        "## Already Bought",
        `**${result.profileName}** has already bought **[${result.item.title}](${result.item.url})**.`,
        REMINDER_COLOR,
      );
    case "out_of_stock":
      return buildErrorContainer(
        "## Out of Stock",
        `**[${result.item.title}](${result.item.url})** is currently out of stock.`,
      );
    case "insufficient_gold": {
      const shortfall = Math.max(0, result.requiredGold - result.currentGold);
      return buildErrorContainer(
        "## Insufficient Gold",
        [
          `**${result.profileName}** does not have enough Gold to buy **[${result.item.title}](${result.item.url})**.`,
          `💰 **Required:** \`${result.requiredGold.toLocaleString()}\` Gold`,
          `💰 **Current:** \`${result.currentGold.toLocaleString()}\` Gold (need \`${shortfall.toLocaleString()}\` more)`,
        ].join("\n"),
      );
    }
    case "invalid_cost":
      return buildErrorContainer(
        "## Item Unavailable",
        `**[${result.item.title}](${result.item.url})** has an invalid Gold cost configured in Notion. Please contact a guildmaster.`,
      );
    case "ok": {
      const buyer = options?.discordUserId
        ? `<@${options.discordUserId}> (**${result.profileName}**)`
        : `**${result.profileName}**`;
      const heading = result.isCompanion ? "## 🐾 Companion Adopted!" : "## 🛍️ Item Purchased!";
      const lines = result.isCompanion
        ? [
            `${buyer} adopted **[${result.companionName ?? result.item.title}](${result.companionPageUrl ?? result.item.url})** (${result.companionRarity ?? "Common"})!`,
            `🧾 ${result.deductedGold.toLocaleString()} Gold spent`,
            `💰 You now have ${result.previousGold.toLocaleString()} → ${result.remainingGold.toLocaleString()} Gold`,
            `🍖 Starts at 100 Health (Food Level ${COMPANION_INITIAL_FOOD_LEVEL} • Feeding: 💰 ${(result.companionFeedingCost ?? 5).toLocaleString()} Gold)`,
          ]
        : [
            `${buyer} bought **[${result.item.title}](${result.item.url})**!`,
            `🧾 ${result.deductedGold.toLocaleString()} Gold spent`,
            `💰 You now have ${result.previousGold.toLocaleString()} → ${result.remainingGold.toLocaleString()} Gold`,
          ];
      const container = new ContainerBuilder()
        .setAccentColor(SUCCESS_COLOR)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(heading));

      if (isValidHttpUrl(options?.artworkUrl)) {
        container.addMediaGalleryComponents(
          new MediaGalleryBuilder().addItems(
            new MediaGalleryItemBuilder()
              .setURL(options.artworkUrl)
              .setDescription(truncate(result.companionName ?? result.item.title, 100)),
          ),
        );
      }

      container
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join("\n")));

      return container;
    }
  }
}
