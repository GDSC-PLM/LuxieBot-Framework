import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { Client as NotionClient } from "@notionhq/client";
import type { ChatCommand } from "@/types/discord";
import { getLinkedNotionAccount } from "@/services/NotionLinkService";
import {
  fetchActiveQuests,
  fetchAllBadges,
  fetchAllQuests,
  fetchAllShopItems,
  fetchBadgeArtworkUrl,
  fetchLeaderboard,
  fetchProfileForNotionUser,
  fetchProfilesForNotionUser,
  fetchShopItemArtworkUrl,
  fetchTodayCheckin,
  filterAndSortProfiles,
  filterBadges,
  filterExpiringQuests,
  filterQuests,
  filterShopItems,
  findProfileForNotionUser,
  findQuest,
  getUniqueGuilds,
  hasUserCheckedIn,
  isShopItemBoughtByUser,
  parseBadgeViewMode,
  parseLeaderboardSort,
  parseShopCategory,
  parseShopViewMode,
  performBadgeClaim,
  performShopPurchase,
  type HaribotBadge,
  type HaribotProfile,
  type HaribotQuest,
  type HaribotShopItem,
} from "@/services/haribot/HaribotService";
import {
  BADGES_PAGE_SIZE,
  HARIBOT_CUSTOM_IDS,
  LEADERBOARD_PAGE_SIZE,
  PAGE_SIZE,
  SHOP_PAGE_SIZE,
  buildBadgeCatalogContainer,
  buildBadgeClaimResultContainer,
  buildBadgeDetailContainer,
  buildCheckinContainer,
  buildCheckinResultContainer,
  buildInvalidChannelContainer,
  buildLeaderboardContainer,
  buildNoDailyCheckinContainer,
  buildQuestBoardContainer,
  buildQuestDetailContainer,
  buildQuestNotFoundContainer,
  buildRemindersContainer,
  buildRemindersPermissionErrorContainer,
  buildRemindersSummaryContainer,
  buildShopCatalogContainer,
  buildShopDetailContainer,
  buildShopPurchaseResultContainer,
  resolveBadgeClaimEligibility,
  resolveShopPurchaseEligibility,
} from "@/services/haribot/views";
import {
  attachInteractiveView,
  buildErrorContainer,
  buildNotionErrorContainer,
  buildNotionOfflineContainer,
  getBotClient,
  getTotalPages,
  resolvePaginationPage,
  v2Payload,
  v2Update,
} from "@/utils/discordV2";
import { manilaDate, truncate } from "@/utils/format";

type AutocompleteChoice = { name: string; value: string };
type QuestSubcommand =
  | "board"
  | "details"
  | "reminders"
  | "leaderboard"
  | "checkin"
  | "badges"
  | "shop";

interface SubcommandSpec {
  ephemeral?: boolean;
  execute: (interaction: ChatInputCommandInteraction, notion: NotionClient) => Promise<unknown>;
  autocomplete?: Record<
    string,
    (notion: NotionClient, query: string) => Promise<AutocompleteChoice[]>
  >;
}

function formatAutocompleteChoices(items: AutocompleteChoice[]): AutocompleteChoice[] {
  return items.slice(0, 25).map((item) => ({ name: truncate(item.name, 100), value: item.value }));
}

function filterAutocompleteChoices(
  items: AutocompleteChoice[],
  query: string,
): AutocompleteChoice[] {
  const normalized = query.toLowerCase();
  return formatAutocompleteChoices(
    items.filter((item) => item.name.toLowerCase().includes(normalized)),
  );
}

function buildGuildChoices(
  items: Array<{ guilds: string[] }>,
  query: string,
): AutocompleteChoice[] {
  return filterAutocompleteChoices(
    getUniqueGuilds(items).map((guild) => ({ name: guild, value: guild })),
    query,
  );
}

async function handleBoardSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  const guildFilter = interaction.options.getString("guild")?.trim() || null;
  const difficultyFilter = interaction.options.getString("difficulty")?.trim() || null;
  const showClaimed = interaction.options.getBoolean("show_claimed") ?? false;
  const showExpiredOption = interaction.options.getBoolean("show_expired") ?? false;

  const [allQuests, linkedAccount] = await Promise.all([
    fetchAllQuests(notion),
    getLinkedNotionAccount(interaction.user.id).catch((error) => {
      console.warn("Failed to look up linked Notion account for /quests board:", error);
      return null;
    }),
  ]);

  const linkedProfile = linkedAccount
    ? findProfileForNotionUser(await fetchLeaderboard(notion), linkedAccount.notion_user_id)
    : null;

  const canToggleClaimed = Boolean(linkedAccount);
  const linkedDisplayName = linkedAccount
    ? linkedProfile?.name || linkedAccount.notion_name || interaction.user.displayName
    : null;

  let hideClaimed = canToggleClaimed && !showClaimed;
  let showExpired = showExpiredOption;
  const getFilteredQuests = () =>
    filterQuests(allQuests, {
      guild: guildFilter,
      difficulty: difficultyFilter,
      notionUserId: hideClaimed ? (linkedAccount?.notion_user_id ?? null) : null,
      profile: hideClaimed ? linkedProfile : null,
      expiredOnly: showExpired,
    });

  let filtered = getFilteredQuests();
  let currentPage = 0;
  let selectedQuest: HaribotQuest | null = null;

  const render = (disabled: boolean) =>
    selectedQuest
      ? buildQuestDetailContainer(selectedQuest, true, disabled)
      : buildQuestBoardContainer(
          filtered,
          currentPage,
          {
            guild: guildFilter,
            difficulty: difficultyFilter,
            hiddenFor: hideClaimed ? linkedDisplayName : null,
            canToggleClaimed,
            hideClaimed,
            canToggleExpired: true,
            showExpired,
          },
          disabled,
        );

  return attachInteractiveView(interaction, {
    render,
    interactive: true,
    ownerOnlyMessage: "Only the user who ran `/quests` can interact with this board.",
    onAction: async (i) => {
      if (i.isStringSelectMenu() && i.customId === HARIBOT_CUSTOM_IDS.boardSelect) {
        const quest = filtered.find((q) => q.id === i.values[0]);
        if (!quest) {
          await i.deferUpdate();
          return false;
        }
        selectedQuest = quest;
        return true;
      }

      if (!i.isButton()) return false;

      if (i.customId === HARIBOT_CUSTOM_IDS.boardBack) {
        selectedQuest = null;
        return true;
      }

      if (i.customId === HARIBOT_CUSTOM_IDS.boardToggleClaimed && canToggleClaimed) {
        hideClaimed = !hideClaimed;
        filtered = getFilteredQuests();
        currentPage = 0;
        selectedQuest = null;
        return true;
      }

      if (i.customId === HARIBOT_CUSTOM_IDS.boardToggleExpired) {
        showExpired = !showExpired;
        filtered = getFilteredQuests();
        currentPage = 0;
        selectedQuest = null;
        return true;
      }

      const nextPage = resolvePaginationPage(
        i.customId,
        HARIBOT_CUSTOM_IDS.boardPagination,
        currentPage,
        getTotalPages(filtered.length, PAGE_SIZE),
      );
      if (nextPage === null) return false;

      currentPage = nextPage;
      return true;
    },
  });
}

async function handleDetailsSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  const query = interaction.options.getString("quest", true).trim();
  const quests = await fetchActiveQuests(notion);
  const quest = findQuest(quests, query);

  return interaction.editReply(
    v2Payload(quest ? buildQuestDetailContainer(quest) : buildQuestNotFoundContainer(query)),
  );
}

async function handleRemindersSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  const hasPermission = interaction.memberPermissions?.any([
    PermissionFlagsBits.ManageMessages,
    PermissionFlagsBits.ManageGuild,
  ]);

  if (!hasPermission) {
    return interaction.editReply(v2Payload(buildRemindersPermissionErrorContainer()));
  }

  const targetChannel = interaction.options.getChannel("channel") ?? interaction.channel;
  const withinDays = interaction.options.getInteger("days") ?? 3;

  if (!targetChannel || !("isSendable" in targetChannel) || !targetChannel.isSendable()) {
    return interaction.editReply(v2Payload(buildInvalidChannelContainer()));
  }

  const today = manilaDate();
  const quests = await fetchActiveQuests(notion, true);
  const expiring = filterExpiringQuests(quests, withinDays, today);

  if (expiring.length > 0) {
    await targetChannel.send(v2Payload(buildRemindersContainer(expiring, withinDays, today)));
  }

  return interaction.editReply(
    v2Payload(buildRemindersSummaryContainer(expiring.length, withinDays, targetChannel.id)),
  );
}

async function handleLeaderboardSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  const guildFilter = interaction.options.getString("guild")?.trim() || null;
  const sort = parseLeaderboardSort(interaction.options.getString("sort"));
  const options = { guild: guildFilter, sort };

  const allProfiles = await fetchLeaderboard(notion);
  const filtered = filterAndSortProfiles(allProfiles, options);
  const totalPages = getTotalPages(filtered.length, LEADERBOARD_PAGE_SIZE);
  let currentPage = 0;

  return attachInteractiveView(interaction, {
    render: (disabled) => buildLeaderboardContainer(filtered, currentPage, options, disabled),
    interactive: totalPages > 1,
    ownerOnlyMessage:
      "Only the user who ran `/quests leaderboard` can interact with this leaderboard.",
    onAction: (i) => {
      if (!i.isButton()) return false;
      const nextPage = resolvePaginationPage(
        i.customId,
        HARIBOT_CUSTOM_IDS.leaderboardPagination,
        currentPage,
        totalPages,
      );
      if (nextPage === null) return false;

      currentPage = nextPage;
      return true;
    },
  });
}

async function handleCheckinSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  const today = manilaDate();
  const [entry, linkedAccount] = await Promise.all([
    fetchTodayCheckin(notion, today),
    getLinkedNotionAccount(interaction.user.id).catch((error) => {
      console.warn("Failed to look up linked Notion account for /quests checkin:", error);
      return null;
    }),
  ]);

  if (!entry) {
    return interaction.editReply(v2Payload(buildNoDailyCheckinContainer(today)));
  }

  if (linkedAccount) {
    const linkedProfile = await fetchProfileForNotionUser(notion, linkedAccount.notion_user_id);
    if (hasUserCheckedIn(entry, linkedAccount.notion_user_id, linkedProfile)) {
      const profileName =
        linkedProfile?.name || linkedAccount.notion_name || interaction.user.displayName;
      return interaction.editReply(
        v2Payload(
          buildCheckinResultContainer({
            status: "already_checked_in",
            profileName,
            url: entry.url,
          }),
        ),
      );
    }
  }

  return interaction.editReply(v2Payload(buildCheckinContainer(entry)));
}

async function handleBadgesSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  let [allBadges, linkedAccount] = await Promise.all([
    fetchAllBadges(notion),
    getLinkedNotionAccount(interaction.user.id).catch((error) => {
      console.warn("Failed to look up linked Notion account for /quests badges:", error);
      return null;
    }),
  ]);

  let hasDuplicateProfiles = false;
  let linkedProfile: HaribotProfile | null = null;
  if (linkedAccount) {
    const matchingProfiles = await fetchProfilesForNotionUser(notion, linkedAccount.notion_user_id);
    hasDuplicateProfiles = matchingProfiles.length > 1;
    linkedProfile = matchingProfiles.length === 1 ? matchingProfiles[0]! : null;
  }

  const canToggleView = Boolean(linkedAccount) && !hasDuplicateProfiles;
  const linkedDisplayName = linkedAccount
    ? linkedProfile?.name || linkedAccount.notion_name || interaction.user.displayName
    : null;

  let mode = parseBadgeViewMode(interaction.options.getString("view"), canToggleView);
  const getFilteredBadges = () =>
    filterBadges(allBadges, {
      mode,
      notionUserId: linkedAccount?.notion_user_id ?? null,
      profile: linkedProfile,
    });

  let filtered = getFilteredBadges();
  let currentPage = 0;
  let selectedBadge: HaribotBadge | null = null;
  let selectedArtworkUrl: string | null = null;
  let isBusy = false;

  const clampPage = () => {
    const maxPage = Math.max(0, getTotalPages(filtered.length, BADGES_PAGE_SIZE) - 1);
    currentPage = Math.min(currentPage, maxPage);
  };

  const render = (disabled: boolean) => {
    if (selectedBadge) {
      const eligibility = resolveBadgeClaimEligibility(selectedBadge, {
        hasLinkedAccount: Boolean(linkedAccount),
        profile: linkedProfile,
        notionUserId: linkedAccount?.notion_user_id ?? null,
        hasDuplicateProfiles,
      });
      return buildBadgeDetailContainer(
        selectedBadge,
        {
          artworkUrl: selectedArtworkUrl,
          eligibility,
          currentMana: linkedProfile?.mana ?? null,
          includeBackButton: true,
        },
        disabled,
      );
    }

    return buildBadgeCatalogContainer(
      filtered,
      currentPage,
      {
        mode,
        linkedDisplayName,
        notionUserId: linkedAccount?.notion_user_id ?? null,
        profile: linkedProfile,
        hasDuplicateProfiles,
        canToggleView,
      },
      disabled,
    );
  };

  return attachInteractiveView(interaction, {
    render,
    interactive: true,
    ownerOnlyMessage: "Only the user who ran `/quests badges` can interact with this menu.",
    onAction: async (i) => {
      if (i.isStringSelectMenu() && i.customId === HARIBOT_CUSTOM_IDS.badgesSelect) {
        const badge = filtered.find((b) => b.id === i.values[0]);
        if (!badge) {
          await i.deferUpdate();
          return false;
        }
        await i.deferUpdate();
        selectedArtworkUrl = await fetchBadgeArtworkUrl(notion, badge);
        selectedBadge = badge;
        await i.editReply(v2Update(render(false)));
        return false;
      }

      if (!i.isButton()) return false;

      if (i.customId === HARIBOT_CUSTOM_IDS.badgesBack) {
        selectedBadge = null;
        selectedArtworkUrl = null;
        return true;
      }

      if (i.customId === HARIBOT_CUSTOM_IDS.badgesToggleView && canToggleView) {
        mode = mode === "claimed" ? "available" : "claimed";
        filtered = getFilteredBadges();
        currentPage = 0;
        selectedBadge = null;
        selectedArtworkUrl = null;
        return true;
      }

      if (i.customId === HARIBOT_CUSTOM_IDS.badgesClaim) {
        if (!selectedBadge || !linkedAccount || isBusy) {
          await i.deferUpdate();
          return false;
        }

        isBusy = true;
        await i.deferUpdate();
        try {
          const result = await performBadgeClaim(
            notion,
            selectedBadge.id,
            linkedAccount.notion_user_id,
            interaction.user.displayName,
          );

          if (result.status === "ok") {
            allBadges = allBadges.map((b) => (b.id === result.badge.id ? result.badge : b));
            if (linkedProfile) {
              linkedProfile = {
                ...linkedProfile,
                mana: result.remainingMana,
                badgeIds: Array.from(new Set([...linkedProfile.badgeIds, result.badge.id])),
              };
            }
            selectedBadge = result.badge;
            filtered = getFilteredBadges();
            clampPage();

            await i.editReply(v2Update(render(false)));
            await i.followUp(
              v2Payload(
                buildBadgeClaimResultContainer(result, {
                  discordUserId: i.user.id,
                  artworkUrl: selectedArtworkUrl,
                }),
              ),
            );
          } else {
            if (result.status === "already_claimed") {
              allBadges = allBadges.map((b) => (b.id === result.badge.id ? result.badge : b));
              selectedBadge = result.badge;
            } else if (result.status === "insufficient_mana" && linkedProfile) {
              linkedProfile = { ...linkedProfile, mana: result.currentMana };
            } else if (result.status === "duplicate_profiles") {
              hasDuplicateProfiles = true;
              linkedProfile = null;
            }
            filtered = getFilteredBadges();
            clampPage();

            await i.editReply(v2Update(render(false)));
            await i.followUp({
              ...v2Payload(buildBadgeClaimResultContainer(result)),
              flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
            });
          }
        } catch (error) {
          console.error("Failed to process /quests badges claim:", error);
          await i
            .followUp({
              ...v2Payload(buildNotionErrorContainer(error, "## Badge Claim Failed")),
              flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
            })
            .catch(() => {});
        } finally {
          isBusy = false;
        }
        return false;
      }

      const nextPage = resolvePaginationPage(
        i.customId,
        HARIBOT_CUSTOM_IDS.badgesPagination,
        currentPage,
        getTotalPages(filtered.length, BADGES_PAGE_SIZE),
      );
      if (nextPage === null) return false;

      currentPage = nextPage;
      return true;
    },
  });
}

async function handleShopSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  let [allItems, linkedAccount] = await Promise.all([
    fetchAllShopItems(notion),
    getLinkedNotionAccount(interaction.user.id).catch((error) => {
      console.warn("Failed to look up linked Notion account for /quests shop:", error);
      return null;
    }),
  ]);

  let hasDuplicateProfiles = false;
  let linkedProfile: HaribotProfile | null = null;
  if (linkedAccount) {
    const matchingProfiles = await fetchProfilesForNotionUser(notion, linkedAccount.notion_user_id);
    hasDuplicateProfiles = matchingProfiles.length > 1;
    linkedProfile = matchingProfiles.length === 1 ? matchingProfiles[0]! : null;
  }

  const canToggleView = Boolean(linkedAccount) && !hasDuplicateProfiles;
  const linkedDisplayName = linkedAccount
    ? linkedProfile?.name || linkedAccount.notion_name || interaction.user.displayName
    : null;

  let mode = parseShopViewMode(interaction.options.getString("view"), canToggleView);
  let category = parseShopCategory(interaction.options.getString("category"));
  const getFilteredItems = () =>
    filterShopItems(allItems, {
      mode,
      category,
      notionUserId: linkedAccount?.notion_user_id ?? null,
      profile: linkedProfile,
    });

  let filtered = getFilteredItems();
  let currentPage = 0;
  let selectedItem: HaribotShopItem | null = null;
  let selectedArtworkUrl: string | null = null;
  let isBusy = false;

  const clampPage = () => {
    const maxPage = Math.max(0, getTotalPages(filtered.length, SHOP_PAGE_SIZE) - 1);
    currentPage = Math.min(currentPage, maxPage);
  };

  const render = (disabled: boolean) => {
    if (selectedItem) {
      const eligibility = resolveShopPurchaseEligibility(selectedItem, {
        hasLinkedAccount: Boolean(linkedAccount),
        profile: linkedProfile,
        notionUserId: linkedAccount?.notion_user_id ?? null,
        hasDuplicateProfiles,
      });
      return buildShopDetailContainer(
        selectedItem,
        {
          artworkUrl: selectedArtworkUrl,
          eligibility,
          currentGold: linkedProfile?.gold ?? null,
          includeBackButton: true,
          alreadyOwned: isShopItemBoughtByUser(
            selectedItem,
            linkedAccount?.notion_user_id ?? null,
            linkedProfile,
          ),
        },
        disabled,
      );
    }

    return buildShopCatalogContainer(
      filtered,
      currentPage,
      {
        mode,
        category,
        linkedDisplayName,
        notionUserId: linkedAccount?.notion_user_id ?? null,
        profile: linkedProfile,
        hasDuplicateProfiles,
        canToggleView,
      },
      disabled,
    );
  };

  return attachInteractiveView(interaction, {
    render,
    interactive: true,
    ownerOnlyMessage: "Only the user who ran `/quests shop` can interact with this menu.",
    onAction: async (i) => {
      if (i.isStringSelectMenu() && i.customId === HARIBOT_CUSTOM_IDS.shopSelect) {
        const item = filtered.find((entry) => entry.id === i.values[0]);
        if (!item) {
          await i.deferUpdate();
          return false;
        }
        await i.deferUpdate();
        selectedArtworkUrl = await fetchShopItemArtworkUrl(notion, item);
        selectedItem = item;
        await i.editReply(v2Update(render(false)));
        return false;
      }

      if (!i.isButton()) return false;

      if (i.customId === HARIBOT_CUSTOM_IDS.shopBack) {
        selectedItem = null;
        selectedArtworkUrl = null;
        return true;
      }

      if (i.customId === HARIBOT_CUSTOM_IDS.shopToggleCategory) {
        category = category === "companions" ? "merch" : "companions";
        filtered = getFilteredItems();
        currentPage = 0;
        selectedItem = null;
        selectedArtworkUrl = null;
        return true;
      }

      if (i.customId === HARIBOT_CUSTOM_IDS.shopToggleView && canToggleView) {
        mode = mode === "bought" ? "available" : "bought";
        filtered = getFilteredItems();
        currentPage = 0;
        selectedItem = null;
        selectedArtworkUrl = null;
        return true;
      }

      if (i.customId === HARIBOT_CUSTOM_IDS.shopBuy) {
        if (!selectedItem || !linkedAccount || isBusy) {
          await i.deferUpdate();
          return false;
        }

        isBusy = true;
        await i.deferUpdate();
        try {
          const result = await performShopPurchase(
            notion,
            selectedItem.id,
            linkedAccount.notion_user_id,
            interaction.user.displayName,
          );

          if (result.status === "ok") {
            allItems = allItems.map((entry) => (entry.id === result.item.id ? result.item : entry));
            if (linkedProfile) {
              linkedProfile = {
                ...linkedProfile,
                gold: result.remainingGold,
                ...(result.isCompanion
                  ? {
                      companionIds: Array.from(
                        new Set([...linkedProfile.companionIds, result.item.id]),
                      ),
                    }
                  : {
                      boughtItemIds: Array.from(
                        new Set([...linkedProfile.boughtItemIds, result.item.id]),
                      ),
                    }),
              };
            }
            selectedItem = result.item;
            filtered = getFilteredItems();
            clampPage();

            await i.editReply(v2Update(render(false)));
            await i.followUp(
              v2Payload(
                buildShopPurchaseResultContainer(result, {
                  discordUserId: i.user.id,
                  artworkUrl: selectedArtworkUrl,
                }),
              ),
            );
          } else {
            if (result.status === "already_bought" || result.status === "out_of_stock") {
              allItems = allItems.map((entry) =>
                entry.id === result.item.id ? result.item : entry,
              );
              selectedItem = result.item;
            } else if (result.status === "insufficient_gold" && linkedProfile) {
              linkedProfile = { ...linkedProfile, gold: result.currentGold };
            } else if (result.status === "duplicate_profiles") {
              hasDuplicateProfiles = true;
              linkedProfile = null;
            }
            filtered = getFilteredItems();
            clampPage();

            await i.editReply(v2Update(render(false)));
            await i.followUp({
              ...v2Payload(buildShopPurchaseResultContainer(result)),
              flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
            });
          }
        } catch (error) {
          console.error("Failed to process /quests shop purchase:", error);
          await i
            .followUp({
              ...v2Payload(buildNotionErrorContainer(error, "## Shop Purchase Failed")),
              flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
            })
            .catch(() => {});
        } finally {
          isBusy = false;
        }
        return false;
      }

      const nextPage = resolvePaginationPage(
        i.customId,
        HARIBOT_CUSTOM_IDS.shopPagination,
        currentPage,
        getTotalPages(filtered.length, SHOP_PAGE_SIZE),
      );
      if (nextPage === null) return false;

      currentPage = nextPage;
      return true;
    },
  });
}

const SUBCOMMANDS: Record<QuestSubcommand, SubcommandSpec> = {
  board: {
    execute: handleBoardSubcommand,
    autocomplete: {
      guild: async (notion, query) => buildGuildChoices(await fetchAllQuests(notion), query),
    },
  },
  details: {
    execute: handleDetailsSubcommand,
    autocomplete: {
      quest: async (notion, query) =>
        filterAutocompleteChoices(
          (await fetchActiveQuests(notion)).map((quest) => ({
            name: quest.title,
            value: quest.id,
          })),
          query,
        ),
    },
  },
  reminders: {
    ephemeral: true,
    execute: handleRemindersSubcommand,
  },
  leaderboard: {
    execute: handleLeaderboardSubcommand,
    autocomplete: {
      guild: async (notion, query) => buildGuildChoices(await fetchLeaderboard(notion), query),
    },
  },
  checkin: {
    execute: handleCheckinSubcommand,
  },
  badges: {
    execute: handleBadgesSubcommand,
  },
  shop: {
    execute: handleShopSubcommand,
  },
};

const command: ChatCommand = {
  tag: "notion",
  usage: "/quests [board|details|reminders|leaderboard|checkin|badges|shop]",
  data: new SlashCommandBuilder()
    .setName("quests")
    .setDescription(
      "Browse Haribot Quests, view the leaderboard, inspect rewards, and post deadline reminders",
    )
    .addSubcommand((sub) =>
      sub
        .setName("board")
        .setDescription("Browse active Haribot Quests")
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
        .addBooleanOption((opt) =>
          opt
            .setName("show_claimed")
            .setDescription("Include quests you have already claimed")
            .setRequired(false),
        )
        .addBooleanOption((opt) =>
          opt.setName("show_expired").setDescription("Show expired quests only").setRequired(false),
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
            .setDescription("Show claimed quests only")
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
    )
    .addSubcommand((sub) =>
      sub
        .setName("badges")
        .setDescription("Browse Haribot Rewards / Badges and claim badges with Mana")
        .addStringOption((opt) =>
          opt
            .setName("view")
            .setDescription("Filter badges by claim status")
            .setRequired(false)
            .addChoices(
              { name: "Available", value: "available" },
              { name: "Claimed", value: "claimed" },
              { name: "All", value: "all" },
            ),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("shop")
        .setDescription("Browse the Fundyboo Shop and buy merchandise or companions with Gold")
        .addStringOption((opt) =>
          opt
            .setName("category")
            .setDescription("Browse merchandise or companions")
            .setRequired(false)
            .addChoices(
              { name: "Merchandise", value: "merch" },
              { name: "Companions", value: "companions" },
              { name: "All", value: "all" },
            ),
        )
        .addStringOption((opt) =>
          opt
            .setName("view")
            .setDescription("Filter shop items by purchase status")
            .setRequired(false)
            .addChoices(
              { name: "Available", value: "available" },
              { name: "Bought", value: "bought" },
              { name: "All", value: "all" },
            ),
        ),
    ),

  async autocomplete(interaction) {
    const botClient = getBotClient(interaction);
    if (!botClient.notion) {
      return interaction.respond([]);
    }

    const subcommand = interaction.options.getSubcommand(false) as QuestSubcommand | null;
    const focused = interaction.options.getFocused(true);
    const resolver = subcommand ? SUBCOMMANDS[subcommand]?.autocomplete?.[focused.name] : undefined;

    if (!resolver) {
      return interaction.respond([]);
    }

    try {
      return await interaction.respond(await resolver(botClient.notion, focused.value));
    } catch (error) {
      console.error("Failed to run /quests autocomplete:", error);
      return interaction.respond([]);
    }
  },

  async execute(interaction) {
    const subcommand = interaction.options.getSubcommand();
    const spec = SUBCOMMANDS[subcommand as QuestSubcommand];

    if (!spec) {
      return interaction.reply({
        ...v2Payload(
          buildErrorContainer(
            "## Unknown Subcommand",
            `Unknown \`/quests\` subcommand: \`${subcommand}\`.`,
          ),
        ),
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
      });
    }

    await interaction.deferReply({
      flags: spec.ephemeral ? MessageFlags.Ephemeral : undefined,
    });

    const botClient = getBotClient(interaction);
    if (!botClient.notion) {
      return interaction.editReply(v2Payload(buildNotionOfflineContainer()));
    }

    try {
      return await spec.execute(interaction, botClient.notion);
    } catch (error) {
      console.error("Failed to run /quests:", error);
      return interaction.editReply(v2Payload(buildNotionErrorContainer(error)));
    }
  },
};

export default command;
