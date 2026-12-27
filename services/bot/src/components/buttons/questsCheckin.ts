import { MessageFlags, type ButtonInteraction } from "discord.js";
import type { ComponentHandler } from "@/types/discord";
import { getLinkedNotionAccount } from "@/services/NotionLinkService";
import { performDailyCheckin } from "@/services/haribot/HaribotService";
import {
  HARIBOT_CUSTOM_IDS,
  buildCheckinContainer,
  buildCheckinResultContainer,
  buildNotionNotLinkedContainer,
} from "@/services/haribot/views";
import {
  buildErrorContainer,
  buildNotionErrorContainer,
  buildNotionOfflineContainer,
  getBotClient,
  v2Payload,
  v2Update,
} from "@/utils/discordV2";

const CHECKIN_ID_PREFIX = `${HARIBOT_CUSTOM_IDS.checkinPrefix}:`;

const handler: ComponentHandler<ButtonInteraction> = {
  data: { customId: HARIBOT_CUSTOM_IDS.checkinPrefix },

  async execute(buttonInteraction) {
    try {
      await buttonInteraction.deferReply({ flags: MessageFlags.Ephemeral });

      const botClient = getBotClient(buttonInteraction);
      if (!botClient.notion) {
        await buttonInteraction.editReply(v2Payload(buildNotionOfflineContainer()));
        return;
      }

      const entryId = buttonInteraction.customId.slice(CHECKIN_ID_PREFIX.length);
      if (!entryId) {
        await buttonInteraction.editReply(
          v2Payload(buildErrorContainer("## Invalid Check-in", "This check-in button is invalid.")),
        );
        return;
      }

      const link = await getLinkedNotionAccount(buttonInteraction.user.id);
      if (!link) {
        await buttonInteraction.editReply(v2Payload(buildNotionNotLinkedContainer()));
        return;
      }

      const result = await performDailyCheckin(
        botClient.notion,
        entryId,
        link.notion_user_id,
        buttonInteraction.user.username,
      );

      await buttonInteraction.editReply(v2Payload(buildCheckinResultContainer(result)));

      if (result.status === "ok") {
        try {
          await buttonInteraction.message.edit(v2Update(buildCheckinContainer(result.entry)));
        } catch (editError) {
          console.warn("Failed to refresh daily check-in card:", editError);
        }
      }
    } catch (error) {
      console.error("Failed to process /quests checkin:", error);
      if (buttonInteraction.deferred || buttonInteraction.replied) {
        await buttonInteraction
          .editReply(v2Payload(buildNotionErrorContainer(error, "## Check-in Failed")))
          .catch(() => {});
      }
    }
  },
};

export default handler;
