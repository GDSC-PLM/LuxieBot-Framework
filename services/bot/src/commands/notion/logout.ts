import {
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  SlashCommandBuilder,
  TextDisplayBuilder,
} from "discord.js";
import type { ChatCommand } from "@/types/discord";
import { unlinkNotionAccount } from "@/services/NotionLinkService";

const command: ChatCommand = {
  tag: "notion",
  usage: "/logout",
  data: new SlashCommandBuilder()
    .setName("logout")
    .setDescription("Unlink your Notion account from Discord"),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const unlinked = await unlinkNotionAccount(interaction.user.id);

      const container = new ContainerBuilder()
        .setAccentColor(unlinked ? 0x0f9d58 : 0xfbec5d)
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(unlinked ? "## Notion Unlinked" : "## Not Linked"),
        )
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            unlinked
              ? "Your Notion account has been unlinked from Discord. Run `/login` anytime to connect again."
              : "You don't have a Notion account linked yet. Run `/login` to connect.",
          ),
        );

      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [container],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const container = new ContainerBuilder()
        .setAccentColor(0xff0000)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent("## Notion Logout Error"))
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(message));

      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [container],
      });
    }
  },
};

export default command;
