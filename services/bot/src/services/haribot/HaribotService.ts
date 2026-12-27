import { isFullPage, type Client as NotionClient } from "@notionhq/client";
import type { PageObjectResponse } from "@notionhq/client/build/src/api-endpoints";
import { addDays, manilaDate, truncate } from "@/utils/format";
import {
  createTtlCache,
  extractMultiSelect,
  extractNumber,
  extractPeopleIds,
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
  recentQuestIds: string[];
  dailyCheckinIds: string[];
  url: string;
}

export interface DailyCheckinEntry {
  id: string;
  date: string;
  checkedInCount: number;
  checkedInUserIds: string[];
  url: string;
}

export interface QuestBoardFilter {
  guild?: string | null;
  difficulty?: string | null;
  notionUserId?: string | null;
  profile?: HaribotProfile | null;
  expiredOnly?: boolean;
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
      entry: DailyCheckinEntry;
    }
  | { status: "already_checked_in"; profileName: string; url: string }
  | { status: "profile_not_found" };

const questsCache = createTtlCache<HaribotQuest[]>(CACHE_TTL_MS);
const leaderboardCache = createTtlCache<HaribotProfile[]>(CACHE_TTL_MS);
const checkinLocks = new Map<string, Promise<void>>();

function withCheckinLock<T>(entryId: string, fn: () => Promise<T>): Promise<T> {
  const previous = checkinLocks.get(entryId) ?? Promise.resolve();
  const result = previous.then(fn, fn);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );

  checkinLocks.set(entryId, tail);
  void tail.finally(() => {
    if (checkinLocks.get(entryId) === tail) {
      checkinLocks.delete(entryId);
    }
  });

  return result;
}

export function parseLeaderboardSort(value: string | null): LeaderboardSort {
  if (value === "gold" || value === "mana") return value;
  return "xp";
}

function parseExpiration(page: PageObjectResponse): {
  expiresAt: string | null;
  expiresAtTimestamp: number | null;
} {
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

  return {
    expiresAt: manilaDate(parsed),
    expiresAtTimestamp: parsed.getTime(),
  };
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

  return {
    id: page.id,
    name: truncate(name, 80),
    rank: extractNumber(findProperty(props, ["Rank"])),
    xp: extractNumber(findProperty(props, ["Overall XP", "XP"])) ?? 0,
    gold: extractNumber(findProperty(props, ["Current Gold", "Gold"])) ?? 0,
    mana: extractNumber(findProperty(props, ["Mana"])) ?? 0,
    guilds: extractMultiSelect(findProperty(props, ["Guild", "Guilds"])),
    notionUserIds,
    recentQuestIds: extractRelationIds(
      findProperty(props, ["Recent Quest", "Recent Quests", "Claimed Quests"]),
    ),
    dailyCheckinIds: extractRelationIds(findProperty(props, ["Daily Check in"])),
    url: page.url,
  };
}

function parseDailyCheckinPage(page: PageObjectResponse): DailyCheckinEntry | null {
  const dateProp = findProperty(page.properties, ["Date"]);
  const date = dateProp?.type === "date" ? dateProp.date?.start : undefined;
  if (!date) return null;

  const checkedInUserIds = extractPeopleIds(findProperty(page.properties, ["Checked in"]));

  return {
    id: page.id,
    date,
    checkedInCount: checkedInUserIds.length,
    checkedInUserIds,
    url: page.url,
  };
}

export function compareProfiles(
  a: HaribotProfile,
  b: HaribotProfile,
  sort: LeaderboardSort = "xp",
): number {
  if (sort === "gold") return b.gold - a.gold || b.xp - a.xp || a.name.localeCompare(b.name);
  if (sort === "mana") return b.mana - a.mana || b.xp - a.xp || a.name.localeCompare(b.name);
  return b.xp - a.xp || b.gold - a.gold || a.name.localeCompare(b.name);
}

export function isQuestExpired(
  quest: Pick<HaribotQuest, "expiresAt" | "expiresAtTimestamp">,
  now = Date.now(),
  today = manilaDate(new Date(now)),
): boolean {
  if (quest.expiresAt && quest.expiresAt < today) return true;
  if (quest.expiresAtTimestamp !== null && quest.expiresAtTimestamp < now) return true;
  return false;
}

export function isQuestClaimedByProfile(quest: HaribotQuest, profile: HaribotProfile): boolean {
  if (profile.recentQuestIds.includes(quest.id)) return true;
  return quest.claimedByIds.some((id) => profile.notionUserIds.includes(id));
}

export function filterQuests(
  quests: HaribotQuest[],
  filters: QuestBoardFilter,
  now = Date.now(),
): HaribotQuest[] {
  const guildLower = filters.guild?.toLowerCase() ?? null;
  const difficultyLower = filters.difficulty?.toLowerCase() ?? null;
  const today = filters.expiredOnly !== undefined ? manilaDate(new Date(now)) : "";

  const filtered = quests.filter((quest) => {
    if (filters.expiredOnly !== undefined && isQuestExpired(quest, now, today) !== filters.expiredOnly) {
      return false;
    }
    if (guildLower && !quest.guilds.some((g) => g.toLowerCase() === guildLower)) {
      return false;
    }
    if (difficultyLower && quest.difficulty.toLowerCase() !== difficultyLower) {
      return false;
    }
    if (filters.notionUserId && quest.claimedByIds.includes(filters.notionUserId)) {
      return false;
    }
    if (filters.profile && isQuestClaimedByProfile(quest, filters.profile)) {
      return false;
    }
    return true;
  });

  if (filters.expiredOnly) {
    return filtered.sort((a, b) => {
      if (a.expiresAt && b.expiresAt && a.expiresAt !== b.expiresAt) {
        return b.expiresAt.localeCompare(a.expiresAt);
      }
      if (a.expiresAtTimestamp !== null && b.expiresAtTimestamp !== null && a.expiresAtTimestamp !== b.expiresAtTimestamp) {
        return b.expiresAtTimestamp - a.expiresAtTimestamp;
      }
      return a.title.localeCompare(b.title);
    });
  }

  return filtered;
}

export function findQuest(quests: HaribotQuest[], query: string): HaribotQuest | null {
  const q = query.toLowerCase();
  return (
    quests.find((quest) => quest.id === query) ??
    quests.find((quest) => quest.title.toLowerCase() === q) ??
    quests.find((quest) => quest.title.toLowerCase().includes(q)) ??
    null
  );
}

export function filterExpiringQuests(
  quests: HaribotQuest[],
  withinDays: number,
  today = manilaDate(),
): HaribotQuest[] {
  const cutoff = addDays(today, withinDays);
  return quests.filter(
    (quest) => quest.expiresAt !== null && quest.expiresAt >= today && quest.expiresAt <= cutoff,
  );
}

export function filterAndSortProfiles(
  profiles: HaribotProfile[],
  options: { guild?: string | null; sort: LeaderboardSort },
): HaribotProfile[] {
  const guildLower = options.guild?.toLowerCase() ?? null;
  return profiles
    .filter((profile) => {
      if (!guildLower) return true;
      return profile.guilds.some((g) => g.toLowerCase() === guildLower);
    })
    .sort((a, b) => compareProfiles(a, b, options.sort));
}

export function getUniqueGuilds(items: Array<{ guilds: string[] }>): string[] {
  return Array.from(new Set(items.flatMap((item) => item.guilds))).sort((a, b) =>
    a.localeCompare(b),
  );
}

export function findProfileForNotionUser(
  profiles: HaribotProfile[],
  notionUserId: string,
): HaribotProfile | null {
  return profiles.find((profile) => profile.notionUserIds.includes(notionUserId)) ?? null;
}

export function hasUserCheckedIn(
  entry: DailyCheckinEntry,
  notionUserId: string,
  profile?: HaribotProfile | null,
): boolean {
  if (entry.checkedInUserIds.includes(notionUserId)) return true;
  if (!profile) return false;
  if (entry.checkedInUserIds.some((id) => profile.notionUserIds.includes(id))) return true;
  return profile.dailyCheckinIds.includes(entry.id);
}

export async function fetchAllQuests(
  notion: NotionClient,
  bypassCache = false,
): Promise<HaribotQuest[]> {
  if (!bypassCache) {
    const cached = questsCache.get();
    if (cached) return cached;
  }

  const pages = await queryAllPages(notion, HARIBOT_QUESTS_DATA_SOURCE_ID);

  const quests = pages.map(parseQuestPage).sort((a, b) => {
    if (a.expiresAt && b.expiresAt) return a.expiresAt.localeCompare(b.expiresAt);
    if (a.expiresAt) return -1;
    if (b.expiresAt) return 1;
    return a.title.localeCompare(b.title);
  });

  questsCache.set(quests);
  return quests;
}

export async function fetchActiveQuests(
  notion: NotionClient,
  bypassCache = false,
): Promise<HaribotQuest[]> {
  const now = Date.now();
  const today = manilaDate(new Date(now));
  const quests = await fetchAllQuests(notion, bypassCache);
  return quests.filter((quest) => !isQuestExpired(quest, now, today));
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
  const profiles = pages.map(parseProfilePage).sort((a, b) => compareProfiles(a, b, "xp"));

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

export async function fetchProfileForNotionUser(
  notion: NotionClient,
  notionUserId: string,
): Promise<HaribotProfile | null> {
  const page = await findProfileByNotionUserId(notion, notionUserId);
  return page ? parseProfilePage(page) : null;
}

export function performDailyCheckin(
  notion: NotionClient,
  entryId: string,
  notionUserId: string,
  fallbackName: string,
): Promise<DailyCheckinResult> {
  return withCheckinLock(entryId, async () => {
    const [freshProfilePage, freshCheckinPage] = await Promise.all([
      findProfileByNotionUserId(notion, notionUserId),
      notion.pages.retrieve({ page_id: entryId }),
    ]);

    if (!freshProfilePage) {
      return { status: "profile_not_found" };
    }
    if (!isFullPage(freshCheckinPage)) {
      throw new Error("Could not retrieve the latest Daily Check-in entry from Notion.");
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
    const previousXp =
      extractNumber(findProperty(freshProfilePage.properties, ["Overall XP"])) ?? 0;
    const previousNewXp =
      extractNumber(findProperty(freshProfilePage.properties, ["Newly Obtained XP"])) ?? 0;
    const newXp = previousXp + DAILY_CHECKIN_XP;

    // Update the profile first so a partial failure never locks the user out of XP.
    await notion.pages.update({
      page_id: freshProfilePage.id,
      properties: {
        [checkinPropKey]: {
          relation: mergedRelationIds.map((id) => ({ id })),
        },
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
          page_id: freshProfilePage.id,
          properties: {
            [checkinPropKey]: {
              relation: existingRelationIds.map((id) => ({ id })),
            },
            "Newly Obtained XP": { number: previousNewXp },
          },
        });
      } catch (rollbackError) {
        console.error("Failed to roll back Haribot profile check-in update:", rollbackError);
      }
      throw error;
    }

    leaderboardCache.clear();

    const parsedEntry = parseDailyCheckinPage(freshCheckinPage);
    const entry: DailyCheckinEntry = parsedEntry
      ? {
          ...parsedEntry,
          checkedInCount: mergedPeopleIds.length,
          checkedInUserIds: mergedPeopleIds,
        }
      : {
          id: entryId,
          date: manilaDate(),
          checkedInCount: mergedPeopleIds.length,
          checkedInUserIds: mergedPeopleIds,
          url: freshCheckinPage.url,
        };

    return {
      status: "ok",
      profileName,
      previousXp,
      newXp,
      totalCheckedIn: mergedPeopleIds.length,
      url: freshCheckinPage.url,
      entry,
    };
  });
}
