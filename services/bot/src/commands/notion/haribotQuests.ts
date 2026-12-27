import {
  ChannelType,
  ComponentType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ContainerBuilder,
  type Message,
  type MessageComponentInteraction,
  type SendableChannels,
} from "discord.js";
import type { Client as NotionClient } from "@notionhq/client";
import type { ChatCommand } from "@/types/discord";
import type { LuxieBotClient } from "@/structures/LuxieBotClient";
import { getLinkedNotionAccount } from "@/services/NotionLinkService";
import {
  DAILY_CHECKIN_URL,
  DAILY_CHECKIN_XP,
  HARIBOT_PROFILES_URL,
  addDays,
  fetchActiveQuests,
  fetchLeaderboard,
  fetchTodayCheckin,
  findMatchingProfile,
  isQuestClaimedByProfile,
  manilaDate,
  parseLeaderboardSort,
  performDailyCheckin,
  truncate,
  type HaribotProfile,
  type HaribotQuest,
} from "@/services/haribot/HaribotService";
import {
  LEADERBOARD_PAGE_SIZE,
  PAGE_SIZE,
  REMINDER_COLOR,
  SUCCESS_COLOR,
  buildCheckinContainer,
  buildErrorContainer,
  buildInfoContainer,
  buildLeaderboardContainer,
  buildQuestBoardContainer,
  buildQuestDetailContainer,
  buildRemindersContainer,
  getErrorMessage,
  resolvePaginationPage,
} from "@/services/haribot/views";

export { fetchActiveQuests, fetchLeaderboard, buildRemindersContainer };
export type { HaribotProfile, HaribotQuest };

const COLLECTOR_TIMEOUT_MS = 120_000;
const NO_MENTIONS = { parse: [] };

function buildAutocompleteChoices(
  items: Array<{ name: string; value: string }>,
  query: string,
): Array<{ name: string; value: string }> {
  return items
    .filter((item) => item.name.toLowerCase().includes(query))
    .slice(0, 25)
    .map((item) => ({ name: truncate(item.name, 100), value: item.value }));
}

function buildGuildChoices(guilds: string[], query: string) {
  const uniqueSorted = Array.from(new Set(guilds)).sort((a, b) => a.localeCompare(b));
  return buildAutocompleteChoices(
    uniqueSorted.map((guild) => ({ name: guild, value: guild })),
    query,
  );
}

function attachComponentCollector(
  response: Message,
  interaction: ChatInputCommandInteraction,
  options: {
    ownerOnlyMessage?: string;
    componentType?: ComponentType.Button;
    onCollect: (componentInteraction: MessageComponentInteraction) => Promise<unknown>;
    renderDisabled: () => ContainerBuilder;
  },
) {
  const collector = response.createMessageComponentCollector({
    time: COLLECTOR_TIMEOUT_MS,
    ...(options.componentType !== undefined ? { componentType: options.componentType } : {}),
  });

  collector.on("collect", async (componentInteraction) => {
    if (options.ownerOnlyMessage && componentInteraction.user.id !== interaction.user.id) {
      return componentInteraction.reply({
        content: options.ownerOnlyMessage,
        flags: MessageFlags.Ephemeral,
      });
    }
    await options.onCollect(componentInteraction);
  });

  collector.on("end", async () => {
    try {
      await interaction.editReply({
        components: [options.renderDisabled()],
        allowedMentions: NO_MENTIONS,
      });
    } catch {}
  });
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
    allowedMentions: NO_MENTIONS,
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
    if (guildFilter && !quest.guilds.some((g) => g.toLowerCase() === guildFilter.toLowerCase())) {
      return false;
    }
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
    allowedMentions: NO_MENTIONS,
  });

  if (filtered.length === 0) return;

  attachComponentCollector(response, interaction, {
    ownerOnlyMessage: "Only the user who ran `/quests` can interact with this board.",
    onCollect: async (i) => {
      if (i.isStringSelectMenu() && i.customId === "quests_select") {
        const quest = filtered.find((q) => q.id === i.values[0]);
        if (!quest) return;
        selectedQuest = quest;
        return i.update({
          components: [buildQuestDetailContainer(quest, true)],
          allowedMentions: NO_MENTIONS,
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
        allowedMentions: NO_MENTIONS,
      });
    },
    renderDisabled: () =>
      selectedQuest
        ? buildQuestDetailContainer(selectedQuest, true, true)
        : buildQuestBoardContainer(filtered, currentPage, boardFilters, true),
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
    allowedMentions: NO_MENTIONS,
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
    components: [buildInfoContainer("## Quest Reminders", summary)],
  });
}

async function handleLeaderboardSubcommand(
  interaction: ChatInputCommandInteraction,
  notion: NotionClient,
) {
  const guildFilter = interaction.options.getString("guild")?.trim() || null;
  const sort = parseLeaderboardSort(interaction.options.getString("sort"));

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
    allowedMentions: NO_MENTIONS,
  });

  if (totalPages <= 1) return;

  attachComponentCollector(response, interaction, {
    ownerOnlyMessage:
      "Only the user who ran `/quests leaderboard` can interact with this leaderboard.",
    onCollect: async (i) => {
      if (!i.isButton()) return;
      currentPage = resolvePaginationPage(i.customId, "leaderboard", currentPage, totalPages);
      return i.update({
        components: [
          buildLeaderboardContainer(filtered, currentPage, {
            guild: guildFilter,
            sort,
          }),
        ],
        allowedMentions: NO_MENTIONS,
      });
    },
    renderDisabled: () =>
      buildLeaderboardContainer(filtered, currentPage, { guild: guildFilter, sort }, true),
  });
}

async function handleCheckinButton(
  buttonInteraction: ButtonInteraction,
  notion: NotionClient,
  entryId: string,
  onCheckedIn: (totalCheckedIn: number) => Promise<void>,
) {
  await buttonInteraction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    const link = await getLinkedNotionAccount(buttonInteraction.user.id);
    if (!link) {
      return buttonInteraction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          buildErrorContainer(
            "## Notion Account Not Linked",
            "Your Discord account isn't linked to a Notion account yet. Run `/login` first.",
          ),
        ],
      });
    }

    const result = await performDailyCheckin(
      notion,
      entryId,
      link.notion_user_id,
      buttonInteraction.user.username,
    );

    if (result.status === "profile_not_found") {
      return buttonInteraction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          buildErrorContainer(
            "## Haribot Profile Not Found",
            `Your linked Notion account doesn't have a matching row in [Haribot Quests Profiles](${HARIBOT_PROFILES_URL}).`,
          ),
        ],
      });
    }

    if (result.status === "already_checked_in") {
      return buttonInteraction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [
          buildInfoContainer(
            "## Already Checked In",
            `**${result.profileName}** has already checked in today! Check back tomorrow (UTC+8) or view [today's entry in Notion](${result.url}).`,
            REMINDER_COLOR,
          ),
        ],
        allowedMentions: NO_MENTIONS,
      });
    }

    await buttonInteraction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [
        buildInfoContainer(
          "## Daily Check-in Complete!",
          [
            `Welcome back, **${result.profileName}**!`,
            `🔋 **XP Awarded:** +${DAILY_CHECKIN_XP} XP`,
            `⭐ **Overall XP:** \`${result.previousXp}\` → \`${result.newXp}\``,
            `👥 **Checked in today:** ${result.totalCheckedIn}`,
          ].join("\n"),
          SUCCESS_COLOR,
        ),
      ],
      allowedMentions: NO_MENTIONS,
    });

    await onCheckedIn(result.totalCheckedIn);
  } catch (error) {
    console.error("Failed to process /quests checkin:", error);
    await buttonInteraction.editReply({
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
    return interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: [
        buildInfoContainer(
          "## No Daily Check-in Open",
          `No check-in entry exists for \`${today}\` (UTC+8) yet. Once Notion creates today's row, run \`/quests checkin\` again or open [Daily Check-in](${DAILY_CHECKIN_URL}).`,
          REMINDER_COLOR,
        ),
      ],
      allowedMentions: NO_MENTIONS,
    });
  }

  let currentEntry = entry;
  const response = await interaction.editReply({
    flags: MessageFlags.IsComponentsV2,
    components: [buildCheckinContainer(currentEntry)],
    allowedMentions: NO_MENTIONS,
  });

  attachComponentCollector(response, interaction, {
    componentType: ComponentType.Button,
    onCollect: async (buttonInteraction) => {
      if (!buttonInteraction.isButton()) return;
      if (buttonInteraction.customId !== `quests:checkin:${currentEntry.id}`) return;

      await handleCheckinButton(buttonInteraction, notion, currentEntry.id, async (total) => {
        try {
          const refreshed = await fetchTodayCheckin(notion, today);
          currentEntry = refreshed ?? {
            ...currentEntry,
            checkedInCount: total,
          };
          await interaction.editReply({
            components: [buildCheckinContainer(currentEntry)],
            allowedMentions: NO_MENTIONS,
          });
        } catch {}
      });
    },
    renderDisabled: () => buildCheckinContainer(currentEntry, true),
  });
}

const SUBCOMMAND_HANDLERS: Record<
  string,
  (interaction: ChatInputCommandInteraction, notion: NotionClient) => Promise<unknown>
> = {
  board: handleBoardSubcommand,
  details: handleDetailsSubcommand,
  reminders: handleRemindersSubcommand,
  leaderboard: handleLeaderboardSubcommand,
  checkin: handleCheckinSubcommand,
};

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

        return interaction.respond(
          buildGuildChoices(
            profiles.flatMap((p) => p.guilds),
            query,
          ),
        );
      }

      const quests = await fetchActiveQuests(botClient.notion);
      if (focused.name === "guild") {
        return interaction.respond(
          buildGuildChoices(
            quests.flatMap((q) => q.guilds),
            query,
          ),
        );
      }

      if (focused.name === "quest") {
        return interaction.respond(
          buildAutocompleteChoices(
            quests.map((q) => ({ name: q.title, value: q.id })),
            query,
          ),
        );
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

    const handler = SUBCOMMAND_HANDLERS[subcommand];
    if (!handler) return;

    try {
      return await handler(interaction, botClient.notion);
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
