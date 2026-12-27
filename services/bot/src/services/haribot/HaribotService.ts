import { isFullPage, type Client as NotionClient } from "@notionhq/client";
import type { PageObjectResponse } from "@notionhq/client/build/src/api-endpoints";
import type { ChatInputCommandInteraction } from "discord.js";
import {
  createTtlCache,
  extractMultiSelect,
  extractNumber,
  extractPeopleIds,
  extractPeopleNames,
  extractPersonName,
  extractRelationIds,
  extractText,
  extractTitle,
  findProperty,
  findPropertyKey,
  queryAllPages,
} from "./notionProps";

export const HARIBOT_QUESTS_URL = "https://app.notion.com/p/27bc5d8d20d0806da65fd901b24804d7";
export const HARIBOT_PROFILES_URL = "https://app.notion.com/p/27bc5d8d20d080239921fb9805c3fe88";
export const DAILY_CHECKIN_URL = "https://app.notion.com/p/390c5d8d20d08010941bee8d607a8908";
export const DAILY_CHECKIN_XP = 10;

const HARIBOT_QUESTS_DATA_SOURCE_ID = "27bc5d8d-20d0-808a-8c85-000b7c543c81";
const HARIBOT_PROFILES_DATA_SOURCE_ID = "27bc5d8d-20d0-8005-bf88-000b02430521";
const DAILY_CHECKIN_DATA_SOURCE_ID = "390c5d8d-20d0-80d6-b389-000bfdab88e1";
const PROFILE_DAILY_CHECKIN_FALLBACK = "Daily Check in\u00a0";

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const CACHE_TTL_MS = 30_000;

export interface HaribotQuest {
  id: string;
  title: string;
  description: string;
  difficulty: string;
  xp: number | null;
  gold: number | null;
  rewardText: string | null;
  guilds: string[];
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

export interface DailyCheckinEntry {
  id: string;
  date: string;
  checkedInCount: number;
  url: string;
}

export type LeaderboardSort = "xp" | "gold" | "mana";

export type DailyCheckinResult =
  | {
      status: "ok";
      profileName: string;
      previousXp: number;
      newXp: number;
      totalCheckedIn: number;
      url: string;
    }
  | { status: "already_checked_in"; profileName: string; url: string }
  | { status: "profile_not_found" };

const questsCache = createTtlCache<HaribotQuest[]>(CACHE_TTL_MS);
const leaderboardCache = createTtlCache<HaribotProfile[]>(CACHE_TTL_MS);

export function manilaDate(value: Date | string = new Date()): string {
  const date = new Date(value);
  return new Date(date.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(dateString: string, days: number): string {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(fromDate: string, toDate: string): number {
  const from = new Date(`${fromDate}T00:00:00Z`).getTime();
  const to = new Date(`${toDate}T00:00:00Z`).getTime();
  return Math.round((to - from) / 86_400_000);
}

export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 3).trimEnd()}...`;
}

export function parseLeaderboardSort(value: string | null): LeaderboardSort {
  if (value === "gold" || value === "mana") return value;
  return "xp";
}

function parseExpiration(
  page: PageObjectResponse,
): { expiresAt: string | null; expiresAtTimestamp: number | null } {
  const expirationProp = findProperty(page.properties, ["Expiration"]);
  if (!expirationProp || expirationProp.type !== "date") {
    throw new Error(`Quest ${page.id} has no valid Expiration property`);
  }

  const rawDate = expirationProp.date?.end ?? expirationProp.date?.start ?? null;
  if (!rawDate) {
    return { expiresAt: null, expiresAtTimestamp: null };
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    return { expiresAt: rawDate, expiresAtTimestamp: null };
  }

  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Quest ${page.id} has an invalid expiration: ${rawDate}`);
  }

  return { expiresAt: manilaDate(parsed), expiresAtTimestamp: parsed.getTime() };
}

function parseQuestPage(page: PageObjectResponse): HaribotQuest {
  const props = page.properties;
  const description = extractText(findProperty(props, ["Description"]));
  const difficulty = extractText(findProperty(props, ["Difficulty"])) || "Unspecified";
  const parsedGuilds = extractMultiSelect(findProperty(props, ["Quest Type"]));
  const guilds = parsedGuilds.length > 0 ? parsedGuilds : ["General"];

  const xp = extractNumber(findProperty(props, ["XP Amount"]));
  const gold = extractNumber(findProperty(props, ["Gold Amount"]));
  const rewardText =
    ["XP Reward", "Gold Reward", "Mana Reward"]
      .map((name) => extractText(findProperty(props, [name])))
      .filter(Boolean)
      .join(" + ") || null;

  const { expiresAt, expiresAtTimestamp } = parseExpiration(page);

  return {
    id: page.id,
    title: extractTitle(props, "Untitled Quest").slice(0, 100),
    description:
      description || "No description provided. Open the quest in Notion for full details.",
    difficulty,
    guilds,
    xp,
    gold,
    rewardText,
    expiresAt,
    expiresAtTimestamp,
    claimedByIds: extractPeopleIds(findProperty(props, ["Claimed by:"])),
    url: page.url,
  };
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

function parseDailyCheckinPage(page: PageObjectResponse): DailyCheckinEntry | null {
  const dateProp = findProperty(page.properties, ["Date"]);
  const date = dateProp?.type === "date" ? dateProp.date?.start : undefined;
  if (!date) return null;

  return {
    id: page.id,
    date,
    checkedInCount: extractPeopleIds(findProperty(page.properties, ["Checked in"])).length,
    url: page.url,
  };
}

export async function fetchActiveQuests(
  notion: NotionClient,
  bypassCache = false,
): Promise<HaribotQuest[]> {
  if (!bypassCache) {
    const cached = questsCache.get();
    if (cached) return cached;
  }

  const now = Date.now();
  const today = manilaDate(new Date(now));
  const pages = await queryAllPages(notion, HARIBOT_QUESTS_DATA_SOURCE_ID);

  const quests = pages
    .map(parseQuestPage)
    .filter((quest) => {
      if (quest.expiresAt && quest.expiresAt < today) return false;
      if (quest.expiresAtTimestamp !== null && quest.expiresAtTimestamp < now) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.expiresAt && b.expiresAt) return a.expiresAt.localeCompare(b.expiresAt);
      if (a.expiresAt) return -1;
      if (b.expiresAt) return 1;
      return a.title.localeCompare(b.title);
    });

  questsCache.set(quests);
  return quests;
}

export async function fetchLeaderboard(
  notion: NotionClient,
  bypassCache = false,
): Promise<HaribotProfile[]> {
  if (!bypassCache) {
    const cached = leaderboardCache.get();
    if (cached) return cached;
  }

  const pages = await queryAllPages(notion, HARIBOT_PROFILES_DATA_SOURCE_ID);
  const profiles = pages
    .map(parseProfilePage)
    .sort((a, b) => b.xp - a.xp || b.gold - a.gold || a.name.localeCompare(b.name));

  leaderboardCache.set(profiles);
  return profiles;
}

export async function fetchTodayCheckin(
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

export function isQuestClaimedByProfile(quest: HaribotQuest, profile: HaribotProfile): boolean {
  if (profile.recentQuestIds.includes(quest.id)) return true;
  return quest.claimedByIds.some((id) => profile.notionUserIds.includes(id));
}

export function findMatchingProfile(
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

export async function performDailyCheckin(
  notion: NotionClient,
  entryId: string,
  notionUserId: string,
  fallbackName: string,
): Promise<DailyCheckinResult> {
  const profilePage = await findProfileByNotionUserId(notion, notionUserId);
  if (!profilePage) {
    return { status: "profile_not_found" };
  }

  // Re-fetch both pages concurrently right before updating to minimize race windows.
  const [freshCheckinPage, freshProfilePage] = await Promise.all([
    notion.pages.retrieve({ page_id: entryId }),
    notion.pages.retrieve({ page_id: profilePage.id }),
  ]);

  if (!isFullPage(freshCheckinPage)) {
    throw new Error("Could not retrieve the latest Daily Check-in entry from Notion.");
  }
  if (!isFullPage(freshProfilePage)) {
    throw new Error("Could not retrieve your Haribot profile from Notion.");
  }

  const profileName =
    extractText(findProperty(freshProfilePage.properties, ["Name"])) || fallbackName;
  const checkinPropKey =
    findPropertyKey(freshProfilePage.properties, ["Daily Check in"]) ??
    PROFILE_DAILY_CHECKIN_FALLBACK;

  const existingPeopleIds = extractPeopleIds(
    findProperty(freshCheckinPage.properties, ["Checked in"]),
  );
  const existingRelationIds = extractRelationIds(freshProfilePage.properties[checkinPropKey]);

  if (existingPeopleIds.includes(notionUserId) || existingRelationIds.includes(entryId)) {
    return {
      status: "already_checked_in",
      profileName,
      url: freshCheckinPage.url,
    };
  }

  const mergedPeopleIds = Array.from(new Set([...existingPeopleIds, notionUserId]));
  const mergedRelationIds = Array.from(new Set([...existingRelationIds, entryId]));
  const previousXp = extractNumber(findProperty(freshProfilePage.properties, ["Overall XP"])) ?? 0;
  const previousNewXp =
    extractNumber(findProperty(freshProfilePage.properties, ["Newly Obtained XP"])) ?? 0;
  const newXp = previousXp + DAILY_CHECKIN_XP;

  // Update the profile first so a partial failure never locks the user out of XP.
  await notion.pages.update({
    page_id: profilePage.id,
    properties: {
      [checkinPropKey]: {
        relation: mergedRelationIds.map((id) => ({ id })),
      },
      "Overall XP": { number: newXp },
      "Newly Obtained XP": { number: DAILY_CHECKIN_XP },
    },
  });

  try {
    await notion.pages.update({
      page_id: entryId,
      properties: {
        "Checked in": {
          people: mergedPeopleIds.map((id) => ({ id })),
        },
      },
    });
  } catch (error) {
    // Best-effort rollback of the profile update if recording the check-in fails.
    try {
      await notion.pages.update({
        page_id: profilePage.id,
        properties: {
          [checkinPropKey]: {
            relation: existingRelationIds.map((id) => ({ id })),
          },
          "Overall XP": { number: previousXp },
          "Newly Obtained XP": { number: previousNewXp },
        },
      });
    } catch (rollbackError) {
      console.error("Failed to roll back Haribot profile check-in update:", rollbackError);
    }
    throw error;
  }

  leaderboardCache.clear();

  return {
    status: "ok",
    profileName,
    previousXp,
    newXp,
    totalCheckedIn: mergedPeopleIds.length,
    url: freshCheckinPage.url,
  };
}
