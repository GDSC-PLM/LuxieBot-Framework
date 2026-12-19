import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
  ModalBuilder,
  LabelBuilder,
  TextInputBuilder,
  TextInputStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  FileUploadBuilder,
  SectionBuilder,
  ThumbnailBuilder,
  type ButtonInteraction,
} from "discord.js";
import { type Client as NotionClient } from "@notionhq/client";
import { type ChatCommand } from "@/types/discord";
import { type LuxieBotClient } from "@/structures/LuxieBotClient";

const RESOURCES_HUB_URL =
  "https://app.notion.com/p/GDGoC-PLM-Resources-Hub-3b6c5d8d20d080a78772d896639d6918";
const RESOURCES_HUB_ID = "3b6c5d8d-20d0-8044-9ced-dd3848ba51e4";

const OVERVIEW = `This is our official, living knowledge base built **by the community, for the community**.

💼 **Career & Opportunity**
  \`Internship prep, portfolio tips, and tech resume guidance.\`

🚀 **Cheat Sheets**
  \`Quick-reference, single-page condensations meant to be glanced at.\`

🗃️ **Curated External Resource Lists**
  \`Collections of genuinely useful outside links and playlists.\`

📃 **Documentation & Language Knowledge**
  \`Syntax guides, common patterns, and best practices.\`

📒 **Past Subjects/Session Notes**
  \`Recaps from Study Jams, workshops, or academic classes.\`

🛠️ **Platforms & Tools**
  \`Practical guides for the platforms our tracks actually use.\`

🗂️ **Project Documentation & PAR Archives**
  \`Documentation and reports from completed projects.\`

▶️ **Recorded Walkthroughs/Screen Recordings** 
  \`Short screen recordings for processes that are easier to show than explain in text.\`

📝 **Reviewers**
  \`Structured study materials to learn or refresh a specific tool or skill.\`

🧭 **Tutorials & Guides**
  \`Step-by-step walkthroughs for building something from start to finish.\`

📋 **Templates**
  \`Reusable starting points for common deliverables.\``;

const CATEGORY_OPTIONS = [
  { label: "Reviewers", value: "Reviewers", emoji: "📝" },
  {
    label: "Documentation & Language Knowledge",
    value: "Documentation & Language Knowledge",
    emoji: "📃",
  },
  { label: "Platforms & Tools", value: "Platforms & Tools", emoji: "🛠️" },
  { label: "Cheat Sheets", value: "Cheat Sheets", emoji: "🚀" },
  {
    label: "Past Subjects/Session Notes",
    value: "Past Subjects/Session Notes",
    emoji: "📒",
  },
  { label: "Tutorials & Guides", value: "Tutorials & Guides", emoji: "🧭" },
  {
    label: "Curated External Resource Lists",
    value: "Curated External Resource Lists",
    emoji: "🗃️",
  },
  { label: "Templates", value: "Templates", emoji: "📋" },
  {
    label: "Project Documentation & PAR Archives",
    value: "Project Documentation & PAR Archives",
    emoji: "🗂️",
  },
  { label: "Career & Opportunity", value: "Career & Opportunity", emoji: "💼" },
  {
    label: "Recorded Walkthroughs/Screen Recordings",
    value: "Recorded Walkthroughs/Screen Recordings",
    emoji: "▶️",
  },
] as const;

const RESOURCES_PER_PAGE = 5;

interface ResourceItem {
  title: string;
  url: string;
  category: string;
  about: string;
  submittedBy: string;
  coverUrl?: string;
}

interface CreateResourceInput {
  title: string;
  url: string;
  category: string;
  about: string;
  userNotionEmail: string;
  coverFile: {
    name: string;
    url: string;
  };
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

async function fetchResources(notion: any) {
  try {
    const db = await notion.databases.retrieve({
      database_id: RESOURCES_HUB_ID,
    });
    const sourceID = db.data_sources[0].id;

    const result = await notion.dataSources.query({ data_source_id: sourceID });
    const items: ResourceItem[] = [];

    for (const row of result.results) {
      const props = row.properties;
      const title = props["Resource Name"].title.map((t: any) => t.plain_text).join("");
      if (!title || title.startsWith("[Template]")) continue;

      const url = props["Resource Link"].url;
      const category = props["Category"].multi_select.map((c: any) => c.name).join(", ");
      const about = props["About"].rich_text.map((t: any) => t.plain_text).join("");
      const submittedBy = props["Submitted By"].people.map((u: any) => u.name).join(", ");

      const coverFile = props["Cover Photo"]?.files?.[0];
      const coverFromProp =
        coverFile?.type === "external"
          ? coverFile.external?.url
          : coverFile?.type === "file"
            ? coverFile.file?.url
            : undefined;
      const coverFromPage =
        row.cover?.type === "external"
          ? row.cover.external?.url
          : row.cover?.type === "file"
            ? row.cover.file?.url
            : undefined;
      const coverUrl = coverFromProp ?? coverFromPage;

      items.push({ title, url, category, about, submittedBy, coverUrl });
    }
    return items;
  } catch {
    return [];
  }
}

async function addResource(notion: NotionClient, input: CreateResourceInput) {
  const notionUser = await findNotionUserByEmail(notion, input.userNotionEmail);
  if (!notionUser) {
    throw new Error(`No Notion account matching \`${input.userNotionEmail}\``);
  }

  return await notion.pages.create({
    parent: {
      database_id: RESOURCES_HUB_ID,
    },
    cover: {
      type: "external",
      external: {
        url: input.coverFile.url,
      },
    },
    properties: {
      "Resource Name": {
        title: [
          {
            text: {
              content: input.title,
            },
          },
        ],
      },
      Category: {
        multi_select: [
          {
            name: input.category,
          },
        ],
      },
      "Submitted By": {
        people: [
          {
            id: notionUser.id,
          },
        ],
      },
      "Resource Link": {
        url: input.url,
      },
      About: {
        rich_text: [
          {
            text: {
              content: input.about,
            },
          },
        ],
      },
      "Cover Photo": {
        files: [
          {
            name: input.coverFile.name,
            type: "external",
            external: {
              url: input.coverFile.url,
            },
          },
        ],
      },
    },
  });
}

function formatSingleResource(r: ResourceItem, index: number): string {
  const link = `[${r.title}](${r.url})`;
  const metadata = `**Category:** \`${r.category}\`\n**By:** \`${r.submittedBy}\``;
  const description = `\n> ${r.about}`;
  return `### ${index + 1}. ${link}\n${metadata}${description}`;
}

function buildButtons(activeTab: "overview" | "resources", disabled = false) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("tab_resources")
      .setLabel("Resources")
      .setStyle(activeTab === "resources" ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(disabled || activeTab === "resources"),
    new ButtonBuilder()
      .setCustomId("tab_overview")
      .setLabel("Overview")
      .setStyle(activeTab === "overview" ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(disabled || activeTab === "overview"),
    new ButtonBuilder()
      .setCustomId("tab_submit")
      .setLabel("Submit")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );
}

function buildPaginationRow(page: number, totalPages: number, disabled = false) {
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const isFirst = disabled || safePage <= 0;
  const isLast = disabled || safePage >= totalPages - 1;

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("res_first")
      .setLabel("◀◀\uFE0E")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(isFirst),
    new ButtonBuilder()
      .setCustomId("res_prev")
      .setLabel("◀\uFE0E")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(isFirst),
    new ButtonBuilder()
      .setCustomId("res_page_indicator")
      .setLabel(`${safePage + 1}/${totalPages}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId("res_next")
      .setLabel("▶\uFE0E")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(isLast),
    new ButtonBuilder()
      .setCustomId("res_last")
      .setLabel("▶▶\uFE0E")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(isLast),
  );
}

function buildContainer(
  activeTab: "overview" | "resources",
  resources: ResourceItem[],
  page = 0,
  disabled = false,
) {
  const totalPages = Math.max(1, Math.ceil(resources.length / RESOURCES_PER_PAGE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);

  const container = new ContainerBuilder()
    .setAccentColor(0xfbec5d)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`[**GDGoC PLM Resources Hub**](${RESOURCES_HUB_URL})`),
    );

  if (activeTab === "overview") {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(OVERVIEW));
  } else if (resources.length === 0) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent("*No resources have been submitted yet.*"),
    );
  } else {
    const start = safePage * RESOURCES_PER_PAGE;
    const pageItems = resources.slice(start, start + RESOURCES_PER_PAGE);

    for (const [idx, resource] of pageItems.entries()) {
      const text = new TextDisplayBuilder().setContent(formatSingleResource(resource, start + idx));

      if (resource.coverUrl) {
        container.addSectionComponents(
          new SectionBuilder()
            .addTextDisplayComponents(text)
            .setThumbnailAccessory(new ThumbnailBuilder({ media: { url: resource.coverUrl } })),
        );
      } else {
        container.addTextDisplayComponents(text);
      }
    }

    if (totalPages > 1) {
      container.addActionRowComponents(buildPaginationRow(safePage, totalPages, disabled));
    }
  }

  container.addActionRowComponents(buildButtons(activeTab, disabled));

  return container;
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

function isCollectorTimeout(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    err.code === "InteractionCollectorError"
  );
}

function buildSubmitModal() {
  return new ModalBuilder()
    .setCustomId("modal_submit_resource")
    .setTitle("Submit Resource to Notion")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Resource Title")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("res_title")
            .setStyle(TextInputStyle.Short)
            .setRequired(true),
        ),
      new LabelBuilder()
        .setLabel("Resource URL")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("res_url")
            .setStyle(TextInputStyle.Short)
            .setRequired(true),
        ),
      new LabelBuilder().setLabel("Category").setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId("res_category")
          .setPlaceholder("Select a category")
          .setRequired(true)
          .addOptions(
            CATEGORY_OPTIONS.map((c) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(c.label)
                .setValue(c.value)
                .setEmoji(c.emoji),
            ),
          ),
      ),
      new LabelBuilder()
        .setLabel("Your Notion Email")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("res_email")
            .setStyle(TextInputStyle.Short)
            .setRequired(true),
        ),
      new LabelBuilder()
        .setLabel("About")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("res_about")
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true),
        ),
    );
}

function buildCoverModal(customId: string) {
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle("Upload Cover Photo")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Cover Photo")
        .setDescription("Upload a PNG, JPG, WebP, or GIF image")
        .setFileUploadComponent(
          new FileUploadBuilder()
            .setCustomId("res_cover")
            .setMinValues(1)
            .setMaxValues(1)
            .setRequired(true),
        ),
    );
}

async function handleResourceSubmission(
  triggerInteraction: ButtonInteraction,
  notion: NotionClient,
  userId: string,
) {
  await triggerInteraction.showModal(buildSubmitModal());

  let modalSubmission;
  try {
    modalSubmission = await triggerInteraction.awaitModalSubmit({
      filter: (sub) => sub.customId === "modal_submit_resource" && sub.user.id === userId,
      time: 300_000,
    });
  } catch (err) {
    if (!isCollectorTimeout(err)) {
      console.error("Failed to collect modal submission:", err);
    }
    return;
  }

  const title = modalSubmission.fields.getTextInputValue("res_title");
  const url = modalSubmission.fields.getTextInputValue("res_url");
  const category = modalSubmission.fields.getStringSelectValues("res_category")[0] ?? "";
  const email = modalSubmission.fields.getTextInputValue("res_email");
  const about = modalSubmission.fields.getTextInputValue("res_about");

  const uploadButtonRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_upload_cover_${modalSubmission.id}`)
      .setLabel("Upload Cover Photo")
      .setStyle(ButtonStyle.Primary),
  );

  await modalSubmission.reply({
    content: `Resource details for **${title}** saved! Click below to upload the required cover photo and complete your submission.`,
    components: [uploadButtonRow],
    flags: MessageFlags.Ephemeral,
  });

  const step2Message = await modalSubmission.fetchReply();
  const deadline = Date.now() + 300_000;

  while (Date.now() < deadline) {
    let btnInteraction;
    try {
      btnInteraction = await step2Message.awaitMessageComponent({
        componentType: ComponentType.Button,
        filter: (btn) => btn.user.id === userId,
        time: deadline - Date.now(),
      });
    } catch (err) {
      if (!isCollectorTimeout(err)) {
        console.error("Failed to collect cover button interaction:", err);
      }
      break;
    }

    const coverModalId = `modal_cover_${btnInteraction.id}`;
    await btnInteraction.showModal(buildCoverModal(coverModalId));

    let coverSubmission;
    try {
      coverSubmission = await btnInteraction.awaitModalSubmit({
        filter: (sub) => sub.customId === coverModalId && sub.user.id === userId,
        time: Math.max(1, deadline - Date.now()),
      });
    } catch (err) {
      if (!isCollectorTimeout(err)) {
        console.error("Failed to collect cover modal submission:", err);
      }
      continue;
    }

    await coverSubmission.deferReply({ flags: MessageFlags.Ephemeral });

    const file = coverSubmission.fields.getUploadedFiles("res_cover", true)?.first();
    if (!file) {
      await coverSubmission.editReply({
        content: "No file was uploaded. Please click **Upload Cover Photo** to try again.",
      });
      continue;
    }

    const isImage =
      Boolean(file.contentType?.startsWith("image/")) || /\.(png|jpe?g|webp|gif)$/i.test(file.name);

    if (!isImage) {
      await coverSubmission.editReply({
        content:
          "Invalid file type. Please upload a valid image file (PNG, JPG, WebP, or GIF). Click **Upload Cover Photo** to try again.",
      });
      continue;
    }

    try {
      await addResource(notion, {
        title,
        url,
        category,
        about,
        userNotionEmail: email,
        coverFile: {
          name: file.name,
          url: file.url,
        },
      });

      await coverSubmission.editReply({
        content: `Successfully submitted [${title}](${url}) with cover photo to Notion!`,
      });

      await modalSubmission
        .editReply({
          content: `Successfully submitted **${title}** to Notion with cover photo!`,
          components: [],
        })
        .catch(() => {});

      return;
    } catch (err) {
      console.error("Failed to submit resource:", err);
      await coverSubmission.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [buildErrorContainer("## Notion Error", `\`\`\`${getErrorMessage(err)}\`\`\``)],
      });
    }
  }

  await modalSubmission
    .editReply({
      content: `Submission for **${title}** timed out.`,
      components: [],
    })
    .catch(() => {});
}

const command: ChatCommand = {
  tag: "notion",
  usage: "/resources",
  data: new SlashCommandBuilder()
    .setName("resources")
    .setDescription("Displays our GDGoC PLM Resources Hub and submitted resources"),

  async execute(interaction) {
    await interaction.deferReply({ withResponse: true });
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
      const resources = await fetchResources(botClient.notion);
      const totalPages = Math.max(1, Math.ceil(resources.length / RESOURCES_PER_PAGE));

      let currentTab: "overview" | "resources" = "resources";
      let currentPage = 0;

      const response = await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [buildContainer(currentTab, resources, currentPage)],
      });

      const collector = response.createMessageComponentCollector({
        componentType: ComponentType.Button,
        time: 120000,
      });

      collector.on("collect", async (i) => {
        if (i.user.id !== interaction.user.id) {
          return i.reply({
            content: "Only the user who ran this command can switch tabs.",
            flags: MessageFlags.Ephemeral,
          });
        }

        if (i.customId === "tab_resources" || i.customId === "tab_overview") {
          currentTab = i.customId === "tab_resources" ? "resources" : "overview";
          const updated = buildContainer(currentTab, resources, currentPage);
          return await i.update({ components: [updated] });
        }

        if (
          i.customId === "res_first" ||
          i.customId === "res_prev" ||
          i.customId === "res_next" ||
          i.customId === "res_last"
        ) {
          if (i.customId === "res_first") currentPage = 0;
          else if (i.customId === "res_prev") currentPage = Math.max(0, currentPage - 1);
          else if (i.customId === "res_next")
            currentPage = Math.min(totalPages - 1, currentPage + 1);
          else currentPage = totalPages - 1;

          const updated = buildContainer(currentTab, resources, currentPage);
          return await i.update({ components: [updated] });
        }

        if (i.customId === "tab_submit") {
          handleResourceSubmission(i, botClient.notion!, interaction.user.id).catch((err) => {
            console.error("Resource submission failed:", err);
          });
        }
      });

      collector.on("end", async () => {
        try {
          const disabledContainer = buildContainer(currentTab, resources, currentPage, true);
          await interaction.editReply({ components: [disabledContainer] });
        } catch {}
      });
    } catch (error) {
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
