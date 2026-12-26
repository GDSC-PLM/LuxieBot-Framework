import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  SlashCommandBuilder,
  TextDisplayBuilder,
} from "discord.js";
import type { ChatCommand } from "@/types/discord";
import { getLinkedNotionAccount, startNotionOAuth } from "@/services/NotionLinkService";

const command: ChatCommand = {
  tag: "notion",
  usage: "/login",
  data: new SlashCommandBuilder()
    .setName("login")
    .setDescription("Link your Discord account to your Notion account via OAuth"),

  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const [existing, oauth] = await Promise.all([
        getLinkedNotionAccount(interaction.user.id).catch(() => null),
        startNotionOAuth(interaction.user.id),
      ]);

      const minutes = Math.max(1, Math.round(oauth.expires_in / 60));
      const lines: string[] = [];

      if (existing) {
        const identity = existing.notion_email || existing.notion_name || existing.notion_user_id;
        lines.push(`You are currently linked to **${identity}**.`);
        lines.push(
          `Use the button below if you want to re-link or switch accounts. This link expires in **${minutes} minutes**.`,
        );
      } else {
        lines.push(
          "Click the button below to sign in with Notion and securely link your account to Discord.",
        );
        lines.push(`This link is unique to you and expires in **${minutes} minutes**.`);
      }

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setLabel(existing ? "Re-link Notion Account" : "Connect Notion Account")
          .setStyle(ButtonStyle.Link)
          .setURL(oauth.authorize_url),
      );

      const container = new ContainerBuilder()
        .setAccentColor(existing ? 0x0f9d58 : 0xfbec5d)
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            existing ? "## Notion Already Linked" : "## Connect Notion",
          ),
        )
        .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join("\n\n")))
        .addActionRowComponents(row);

      await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [container],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const container = new ContainerBuilder()
        .setAccentColor(0xff0000)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent("## Notion Login Error"))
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
