import { isFullBlock, isFullPage, type Client as NotionClient } from "@notionhq/client";
import type {
  PageObjectResponse,
  UpdatePageParameters,
} from "@notionhq/client/build/src/api-endpoints";
import { addDays, manilaDate, truncate } from "@/utils/format";
import {
  createTtlCache,
  extractFirstFileAsset,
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
export const HARIBOT_BADGES_URL = "https://www.notion.so/27bc5d8d20d0809dafaff2c30a923272";
export const HARIBOT_SHOP_URL = "https://www.notion.so/27bc5d8d20d0800ba21cf69731b29a88";
export const HARIBOT_COMPANIONS_URL = "https://www.notion.so/27dc5d8d20d0805f80b8efd4d51f4ba6";
export const DAILY_CHECKIN_XP = 10;
export const COMPANION_INITIAL_FOOD_LEVEL = 10;

const HARIBOT_QUESTS_DATA_SOURCE_ID = "27bc5d8d-20d0-808a-8c85-000b7c543c81";
const HARIBOT_PROFILES_DATA_SOURCE_ID = "27bc5d8d-20d0-8005-bf88-000b02430521";
const DAILY_CHECKIN_DATA_SOURCE_ID = "390c5d8d-20d0-80d6-b389-000bfdab88e1";
const HARIBOT_BADGES_DATA_SOURCE_ID = "27bc5d8d-20d0-808b-a1a9-000b9a6459dd";
const HARIBOT_SHOP_DATA_SOURCE_ID = "27bc5d8d-20d0-8008-a5ba-000b2eceede2";
const HARIBOT_COMPANIONS_DATA_SOURCE_ID = "27dc5d8d-20d0-8021-8761-000baa3bbded";
const PROFILE_DAILY_CHECKIN_FALLBACK = "Daily Check in\u00a0";
const PROFILE_BADGES_PROPERTY = "Rewards / Badges";
const PROFILE_BOUGHT_ITEMS_PROPERTY = "Bought Items";
const PROFILE_COMPANIONS_PROPERTY = "Companions";
const COMPANION_FEEDING_COST_BY_RARITY: Record<string, number> = {
  common: 5,
  uncommon: 10,
  rare: 15,
  epic: 20,
};

const CACHE_TTL_MS = 30_000;
const ARTWORK_CACHE_TTL_MS = 5 * 60_000;
const ARTWORK_EXPIRY_BUFFER_MS = 60_000;

export interface HaribotQuest {
  id: string;
  title: string;
  description: string;
  difficulty: string;
  xp: number | null;
  gold: number | null;
  rewardText: string;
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
  badgeIds: string[];
  boughtItemIds: string[];
  companionIds: string[];
  url: string;
}

export interface HaribotBadge {
  id: string;
  title: string;
  amountText: string;
  deductible: number | null;
  requirements: string[];
  claimedByIds: string[];
  coverUrl: string | null;
  url: string;
}

export type BadgeViewMode = "available" | "claimed" | "all";

export type BadgeClaimResult =
  | {
      status: "ok";
      badge: HaribotBadge;
      profileName: string;
      previousMana: number;
      deductedMana: number;
      remainingMana: number;
    }
  | { status: "already_claimed"; badge: HaribotBadge; profileName: string }
  | {
      status: "insufficient_mana";
      badge: HaribotBadge;
      profileName: string;
      currentMana: number;
      requiredMana: number;
    }
  | { status: "profile_not_found" }
  | { status: "duplicate_profiles"; count: number }
  | { status: "invalid_cost"; badge: HaribotBadge };

export interface HaribotShopItem {
  id: string;
  title: string;
  amountText: string;
  deductible: number | null;
  stock: number | null;
  itemTypes: string[];
  requirements: string[];
  boughtByIds: string[];
  petUrl: string | null;
  petExpiryTime: string | null;
  coverUrl: string | null;
  url: string;
}

export type ShopViewMode = "available" | "bought" | "all";
export type ShopCategory = "merch" | "companions" | "all";

export type ShopPurchaseResult =
  | {
      status: "ok";
      item: HaribotShopItem;
      profileName: string;
      previousGold: number;
      deductedGold: number;
      remainingGold: number;
      isCompanion: boolean;
      companionPageId?: string;
      companionPageUrl?: string;
      companionName?: string;
      companionRarity?: string;
      companionFeedingCost?: number;
    }
  | { status: "already_bought"; item: HaribotShopItem; profileName: string }
  | { status: "out_of_stock"; item: HaribotShopItem; profileName: string }
  | {
      status: "insufficient_gold";
      item: HaribotShopItem;
      profileName: string;
      currentGold: number;
      requiredGold: number;
    }
  | { status: "profile_not_found" }
  | { status: "duplicate_profiles"; count: number }
  | { status: "invalid_cost"; item: HaribotShopItem };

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
const badgesCache = createTtlCache<HaribotBadge[]>(CACHE_TTL_MS);
const badgeArtworkCache = new Map<string, { url: string | null; expiresAt: number }>();
const shopCache = createTtlCache<HaribotShopItem[]>(CACHE_TTL_MS);
const shopArtworkCache = new Map<string, { url: string | null; expiresAt: number }>();
const checkinLocks = new Map<string, Promise<void>>();
const badgeClaimLocks = new Map<string, Promise<void>>();
const shopPurchaseLocks = new Map<string, Promise<void>>();

function withLock<T>(
  locks: Map<string, Promise<void>>,
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  const result = previous.then(fn, fn);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );

  locks.set(key, tail);
  void tail.finally(() => {
    if (locks.get(key) === tail) {
      locks.delete(key);
    }
  });

  return result;
}

function withLocks<T>(
  locks: Map<string, Promise<void>>,
  keys: string[],
  fn: () => Promise<T>,
): Promise<T> {
  const sortedUnique = Array.from(new Set(keys)).sort();
  const acquire = (index: number): Promise<T> => {
    if (index >= sortedUnique.length) return fn();
    return withLock(locks, sortedUnique[index]!, () => acquire(index + 1));
  };
  return acquire(0);
}

function withCheckinLock<T>(entryId: string, fn: () => Promise<T>): Promise<T> {
  return withLock(checkinLocks, entryId, fn);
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
  const rewardText = ["XP Reward", "Gold Reward", "Mana Reward"]
    .map((name) => extractText(findProperty(props, [name])))
    .filter(Boolean)
    .join(" + ");

  const { expiresAt, expiresAtTimestamp } = parseExpiration(page);

  return {
    id: page.id,
    title: extractTitle(props, "Untitled Quest").slice(0, 100),
    description: description || "No description provided. Open the quest in Notion for details.",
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
    badgeIds: extractRelationIds(findProperty(props, ["Rewards / Badges"])),
    boughtItemIds: extractRelationIds(findProperty(props, ["Bought Items"])),
    companionIds: extractRelationIds(findProperty(props, ["Companions"])),
    url: page.url,
  };
}

function extractPageCoverUrl(page: PageObjectResponse): string | null {
  if (!page.cover) return null;
  if (page.cover.type === "external") return page.cover.external.url;
  if (page.cover.type === "file") return page.cover.file.url;
  return null;
}

function parseBadgePage(page: PageObjectResponse): HaribotBadge {
  const props = page.properties;
  return {
    id: page.id,
    title: extractTitle(props, "Untitled Badge").slice(0, 100),
    amountText: extractText(findProperty(props, ["Amount"])),
    deductible: extractNumber(findProperty(props, ["Deductible"])),
    requirements: extractMultiSelect(findProperty(props, ["Requirements"])),
    claimedByIds: extractPeopleIds(findProperty(props, ["Claimed by:"])),
    coverUrl: extractPageCoverUrl(page),
    url: page.url,
  };
}

function stripLeadingEmojis(text: string): string {
  return text.replace(/^(?:[\p{Extended_Pictographic}\uFE0F\u200D]+\s*)+/u, "").trim();
}

function parseShopItemPage(page: PageObjectResponse): HaribotShopItem {
  const props = page.properties;
  const petAsset = extractFirstFileAsset(findProperty(props, ["Pet"]));
  const title = stripLeadingEmojis(extractTitle(props, "Untitled Item")) || "Untitled Item";
  return {
    id: page.id,
    title: title.slice(0, 100),
    amountText: extractText(findProperty(props, ["Amount"])),
    deductible: extractNumber(findProperty(props, ["Deductible"])),
    stock: extractNumber(findProperty(props, ["Stock"])),
    itemTypes: extractMultiSelect(findProperty(props, ["Item Type"])),
    requirements: extractMultiSelect(findProperty(props, ["Requirements"])),
    boughtByIds: extractPeopleIds(findProperty(props, ["Bought by:"])),
    petUrl: petAsset?.url ?? null,
    petExpiryTime: petAsset?.expiryTime ?? null,
    coverUrl: extractPageCoverUrl(page),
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
    if (
      filters.expiredOnly !== undefined &&
      isQuestExpired(quest, now, today) !== filters.expiredOnly
    ) {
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
      if (
        a.expiresAtTimestamp !== null &&
        b.expiresAtTimestamp !== null &&
        a.expiresAtTimestamp !== b.expiresAtTimestamp
      ) {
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

export function parseBadgeViewMode(value: string | null, hasLinkedAccount: boolean): BadgeViewMode {
  if (!hasLinkedAccount) return "all";
  if (value === "available" || value === "claimed" || value === "all") return value;
  return "available";
}

export function isBadgeClaimedByUser(
  badge: HaribotBadge,
  notionUserId?: string | null,
  profile?: HaribotProfile | null,
): boolean {
  if (notionUserId && badge.claimedByIds.includes(notionUserId)) return true;
  if (!profile) return false;
  if (profile.badgeIds.includes(badge.id)) return true;
  return badge.claimedByIds.some((id) => profile.notionUserIds.includes(id));
}

export function filterBadges(
  badges: HaribotBadge[],
  options: {
    mode: BadgeViewMode;
    notionUserId?: string | null;
    profile?: HaribotProfile | null;
  },
): HaribotBadge[] {
  if (options.mode === "all") return badges;
  return badges.filter((badge) => {
    const claimed = isBadgeClaimedByUser(badge, options.notionUserId, options.profile);
    return options.mode === "claimed" ? claimed : !claimed;
  });
}

export function isShopItemCompanion(item: Pick<HaribotShopItem, "itemTypes">): boolean {
  return item.itemTypes.some((type) => type.trim().toLowerCase() === "companion");
}

export function isShopItemOutOfStock(item: Pick<HaribotShopItem, "itemTypes" | "stock">): boolean {
  if (item.itemTypes.some((type) => type.trim().toLowerCase() === "out of stock")) {
    return true;
  }
  return item.stock !== null && item.stock <= 0;
}

export function parseShopViewMode(value: string | null, hasLinkedAccount: boolean): ShopViewMode {
  if (!hasLinkedAccount) return "all";
  if (value === "available" || value === "bought" || value === "all") return value;
  return "available";
}

export function parseShopCategory(value: string | null): ShopCategory {
  if (value === "merch" || value === "companions" || value === "all") return value;
  return "merch";
}

export function getCompanionRarity(item: Pick<HaribotShopItem, "itemTypes">): string {
  const match = item.itemTypes.find((type) => {
    const normalized = type.trim().toLowerCase();
    return normalized !== "companion" && normalized !== "out of stock";
  });
  return match?.trim() || "Common";
}

export function getCompanionFeedingCost(rarity: string): number {
  return COMPANION_FEEDING_COST_BY_RARITY[rarity.trim().toLowerCase()] ?? 5;
}

export function deriveCompanionName(itemTitle: string): string {
  const cleaned = stripLeadingEmojis(itemTitle);
  const withoutSuffix = cleaned.replace(/\s+companion$/i, "").trim();
  return withoutSuffix || cleaned || "Companion";
}

export function isShopItemBoughtByUser(
  item: HaribotShopItem,
  notionUserId?: string | null,
  profile?: HaribotProfile | null,
): boolean {
  if (notionUserId && item.boughtByIds.includes(notionUserId)) return true;
  if (!profile) return false;
  if (profile.boughtItemIds.includes(item.id)) return true;
  if (profile.companionIds.includes(item.id)) return true;
  return item.boughtByIds.some((id) => profile.notionUserIds.includes(id));
}

export function filterShopItems(
  items: HaribotShopItem[],
  options: {
    mode: ShopViewMode;
    category?: ShopCategory;
    notionUserId?: string | null;
    profile?: HaribotProfile | null;
  },
): HaribotShopItem[] {
  const category = options.category ?? "merch";
  const scoped = items.filter((item) => {
    if (category === "all") return true;
    return category === "companions" ? isShopItemCompanion(item) : !isShopItemCompanion(item);
  });
  if (options.mode === "all") return scoped;
  return scoped.filter((item) => {
    const bought = isShopItemBoughtByUser(item, options.notionUserId, options.profile);
    if (options.mode === "bought") return bought;
    if (isShopItemCompanion(item)) return !isShopItemOutOfStock(item);
    return !bought && !isShopItemOutOfStock(item);
  });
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

async function findProfilesByNotionUserId(
  notion: NotionClient,
  notionUserId: string,
): Promise<PageObjectResponse[]> {
  const data = await notion.dataSources.query({
    data_source_id: HARIBOT_PROFILES_DATA_SOURCE_ID,
    page_size: 5,
    filter: {
      property: "Person",
      people: { contains: notionUserId },
    },
  });

  const pages: PageObjectResponse[] = [];
  for (const page of data.results) {
    if (isFullPage(page)) pages.push(page);
  }

  return pages;
}

async function findProfileByNotionUserId(
  notion: NotionClient,
  notionUserId: string,
): Promise<PageObjectResponse | null> {
  const pages = await findProfilesByNotionUserId(notion, notionUserId);
  return pages[0] ?? null;
}

export async function fetchProfilesForNotionUser(
  notion: NotionClient,
  notionUserId: string,
): Promise<HaribotProfile[]> {
  const pages = await findProfilesByNotionUserId(notion, notionUserId);
  return pages.map(parseProfilePage);
}

export async function fetchProfileForNotionUser(
  notion: NotionClient,
  notionUserId: string,
): Promise<HaribotProfile | null> {
  const page = await findProfileByNotionUserId(notion, notionUserId);
  return page ? parseProfilePage(page) : null;
}

export async function fetchAllBadges(
  notion: NotionClient,
  bypassCache = false,
): Promise<HaribotBadge[]> {
  if (!bypassCache) {
    const cached = badgesCache.get();
    if (cached) return cached;
  }

  const pages = await queryAllPages(notion, HARIBOT_BADGES_DATA_SOURCE_ID);
  const badges = pages.map(parseBadgePage).sort((a, b) => {
    if (a.deductible !== null && b.deductible !== null && a.deductible !== b.deductible) {
      return a.deductible - b.deductible;
    }
    if (a.deductible !== null) return -1;
    if (b.deductible !== null) return 1;
    return a.title.localeCompare(b.title);
  });

  badgesCache.set(badges);
  return badges;
}

export async function fetchBadgeArtworkUrl(
  notion: NotionClient,
  badge: Pick<HaribotBadge, "id" | "coverUrl">,
  bypassCache = false,
): Promise<string | null> {
  const now = Date.now();
  if (!bypassCache) {
    const cached = badgeArtworkCache.get(badge.id);
    if (cached && cached.expiresAt > now) {
      return cached.url;
    }
  }

  try {
    const response = await notion.blocks.children.list({
      block_id: badge.id,
      page_size: 20,
    });

    for (const block of response.results) {
      if (!isFullBlock(block) || block.type !== "image") continue;

      if (block.image.type === "external") {
        const url = block.image.external.url || null;
        badgeArtworkCache.set(badge.id, {
          url,
          expiresAt: now + ARTWORK_CACHE_TTL_MS,
        });
        return url;
      }

      if (block.image.type === "file") {
        const url = block.image.file.url || null;
        const expiryMs = block.image.file.expiry_time
          ? Date.parse(block.image.file.expiry_time)
          : Number.NaN;
        const expiresAt = Number.isNaN(expiryMs)
          ? now + ARTWORK_CACHE_TTL_MS
          : Math.min(now + ARTWORK_CACHE_TTL_MS, expiryMs - ARTWORK_EXPIRY_BUFFER_MS);
        if (expiresAt > now) {
          badgeArtworkCache.set(badge.id, { url, expiresAt });
        }
        return url;
      }
    }

    const fallback = badge.coverUrl ?? null;
    badgeArtworkCache.set(badge.id, {
      url: fallback,
      expiresAt: now + ARTWORK_CACHE_TTL_MS,
    });
    return fallback;
  } catch (error) {
    console.warn(`Failed to load artwork for badge ${badge.id}:`, error);
    return badge.coverUrl ?? null;
  }
}

export function performBadgeClaim(
  notion: NotionClient,
  badgeId: string,
  notionUserId: string,
  fallbackName: string,
): Promise<BadgeClaimResult> {
  return withLocks(badgeClaimLocks, [`badge:${badgeId}`, `user:${notionUserId}`], async () => {
    const [freshProfiles, freshBadgePage] = await Promise.all([
      findProfilesByNotionUserId(notion, notionUserId),
      notion.pages.retrieve({ page_id: badgeId }),
    ]);

    if (freshProfiles.length === 0) {
      return { status: "profile_not_found" };
    }
    if (freshProfiles.length > 1) {
      return { status: "duplicate_profiles", count: freshProfiles.length };
    }
    if (!isFullPage(freshBadgePage)) {
      throw new Error("Could not retrieve the latest badge entry from Notion.");
    }

    const freshProfilePage = freshProfiles[0]!;
    const profileProps = freshProfilePage.properties;
    const badge = parseBadgePage(freshBadgePage);

    const profileName = extractText(findProperty(profileProps, ["Name"])) || fallbackName;
    const badgesPropKey =
      findPropertyKey(profileProps, ["Rewards / Badges"]) ?? PROFILE_BADGES_PROPERTY;

    const existingProfileBadgeIds = extractRelationIds(profileProps[badgesPropKey]);
    const existingClaimedByIds = extractPeopleIds(
      findProperty(freshBadgePage.properties, ["Claimed by:"]),
    );

    if (existingClaimedByIds.includes(notionUserId) || existingProfileBadgeIds.includes(badgeId)) {
      return { status: "already_claimed", badge, profileName };
    }

    if (badge.deductible === null || badge.deductible < 0) {
      return { status: "invalid_cost", badge };
    }

    const previousMana = extractNumber(findProperty(profileProps, ["Mana"])) ?? 0;
    const previousDeductedMana = extractNumber(findProperty(profileProps, ["Deducted Mana"])) ?? 0;

    if (previousMana < badge.deductible) {
      return {
        status: "insufficient_mana",
        badge,
        profileName,
        currentMana: previousMana,
        requiredMana: badge.deductible,
      };
    }

    const mergedProfileBadgeIds = Array.from(new Set([...existingProfileBadgeIds, badgeId]));
    const mergedClaimedByIds = Array.from(new Set([...existingClaimedByIds, notionUserId]));

    // Mirror performDailyCheckin: write Deducted Mana and let Notion's automation update Mana.
    const profileUpdate: NonNullable<UpdatePageParameters["properties"]> = {
      [badgesPropKey]: {
        relation: mergedProfileBadgeIds.map((id) => ({ id })),
      },
    };
    if (badge.deductible > 0) {
      profileUpdate["Deducted Mana"] = { number: badge.deductible };
    }

    await notion.pages.update({
      page_id: freshProfilePage.id,
      properties: profileUpdate,
    });

    try {
      await notion.pages.update({
        page_id: badgeId,
        properties: {
          "Claimed by:": {
            people: mergedClaimedByIds.map((id) => ({ id })),
          },
        },
      });
    } catch (error) {
      // Best-effort rollback of the profile update if recording the claim on the badge fails.
      try {
        const rollbackUpdate: NonNullable<UpdatePageParameters["properties"]> = {
          [badgesPropKey]: {
            relation: existingProfileBadgeIds.map((id) => ({ id })),
          },
        };
        if (badge.deductible > 0) {
          rollbackUpdate["Deducted Mana"] = { number: previousDeductedMana };
        }
        await notion.pages.update({
          page_id: freshProfilePage.id,
          properties: rollbackUpdate,
        });
      } catch (rollbackError) {
        console.error("Failed to roll back Haribot profile badge claim update:", rollbackError);
      }
      throw error;
    }

    badgesCache.clear();
    leaderboardCache.clear();

    return {
      status: "ok",
      badge: {
        ...badge,
        claimedByIds: mergedClaimedByIds,
      },
      profileName,
      previousMana,
      deductedMana: badge.deductible,
      remainingMana: previousMana - badge.deductible,
    };
  });
}

export async function fetchAllShopItems(
  notion: NotionClient,
  bypassCache = false,
): Promise<HaribotShopItem[]> {
  if (!bypassCache) {
    const cached = shopCache.get();
    if (cached) return cached;
  }

  const pages = await queryAllPages(notion, HARIBOT_SHOP_DATA_SOURCE_ID);
  const items = pages.map(parseShopItemPage).sort((a, b) => {
    if (a.deductible !== null && b.deductible !== null && a.deductible !== b.deductible) {
      return a.deductible - b.deductible;
    }
    if (a.deductible !== null) return -1;
    if (b.deductible !== null) return 1;
    return a.title.localeCompare(b.title);
  });

  shopCache.set(items);
  return items;
}

export async function fetchShopItemArtworkUrl(
  notion: NotionClient,
  item: Pick<HaribotShopItem, "id" | "petUrl" | "petExpiryTime" | "coverUrl">,
  bypassCache = false,
): Promise<string | null> {
  const now = Date.now();
  if (!bypassCache) {
    const cached = shopArtworkCache.get(item.id);
    if (cached && cached.expiresAt > now) {
      return cached.url;
    }
  }

  const tryCacheAsset = (url: string | null, expiryTime: string | null): boolean => {
    if (!url) return false;
    if (!expiryTime) {
      shopArtworkCache.set(item.id, { url, expiresAt: now + ARTWORK_CACHE_TTL_MS });
      return true;
    }
    const expiryMs = Date.parse(expiryTime);
    if (Number.isNaN(expiryMs)) {
      return false;
    }
    const expiresAt = Math.min(now + ARTWORK_CACHE_TTL_MS, expiryMs - ARTWORK_EXPIRY_BUFFER_MS);
    if (expiresAt > now) {
      shopArtworkCache.set(item.id, { url, expiresAt });
      return true;
    }
    return false;
  };

  // Priority 1: Pet property (Files & media), refreshing page if signed URL is near expiry.
  if (item.petUrl) {
    if (tryCacheAsset(item.petUrl, item.petExpiryTime)) {
      return item.petUrl;
    }

    try {
      const freshPage = await notion.pages.retrieve({ page_id: item.id });
      if (isFullPage(freshPage)) {
        const freshPet = extractFirstFileAsset(findProperty(freshPage.properties, ["Pet"]));
        if (freshPet && tryCacheAsset(freshPet.url, freshPet.expiryTime)) {
          return freshPet.url;
        }
      }
    } catch (error) {
      console.warn(`Failed to refresh Pet artwork for shop item ${item.id}:`, error);
    }
  }

  // Priority 2: First image block in page body.
  try {
    const response = await notion.blocks.children.list({
      block_id: item.id,
      page_size: 20,
    });

    for (const block of response.results) {
      if (!isFullBlock(block) || block.type !== "image") continue;

      if (block.image.type === "external") {
        const url = block.image.external.url || null;
        shopArtworkCache.set(item.id, {
          url,
          expiresAt: now + ARTWORK_CACHE_TTL_MS,
        });
        return url;
      }

      if (block.image.type === "file") {
        const url = block.image.file.url || null;
        const expiryMs = block.image.file.expiry_time
          ? Date.parse(block.image.file.expiry_time)
          : Number.NaN;
        const expiresAt = Number.isNaN(expiryMs)
          ? now + ARTWORK_CACHE_TTL_MS
          : Math.min(now + ARTWORK_CACHE_TTL_MS, expiryMs - ARTWORK_EXPIRY_BUFFER_MS);
        if (expiresAt > now) {
          shopArtworkCache.set(item.id, { url, expiresAt });
        }
        return url;
      }
    }

    // Priority 3: Page cover fallback.
    const fallback = item.coverUrl ?? null;
    shopArtworkCache.set(item.id, {
      url: fallback,
      expiresAt: now + ARTWORK_CACHE_TTL_MS,
    });
    return fallback;
  } catch (error) {
    console.warn(`Failed to load artwork for shop item ${item.id}:`, error);
    return item.coverUrl ?? null;
  }
}

export function performShopPurchase(
  notion: NotionClient,
  itemId: string,
  notionUserId: string,
  fallbackName: string,
): Promise<ShopPurchaseResult> {
  return withLocks(shopPurchaseLocks, [`shop:${itemId}`, `user:${notionUserId}`], async () => {
    const [freshProfiles, freshItemPage] = await Promise.all([
      findProfilesByNotionUserId(notion, notionUserId),
      notion.pages.retrieve({ page_id: itemId }),
    ]);

    if (freshProfiles.length === 0) {
      return { status: "profile_not_found" };
    }
    if (freshProfiles.length > 1) {
      return { status: "duplicate_profiles", count: freshProfiles.length };
    }
    if (!isFullPage(freshItemPage)) {
      throw new Error("Could not retrieve the latest shop item from Notion.");
    }

    const freshProfilePage = freshProfiles[0]!;
    const profileProps = freshProfilePage.properties;
    const item = parseShopItemPage(freshItemPage);
    const isCompanion = isShopItemCompanion(item);

    const profileName = extractText(findProperty(profileProps, ["Name"])) || fallbackName;
    const relationPropKey = isCompanion
      ? (findPropertyKey(profileProps, ["Companions"]) ?? PROFILE_COMPANIONS_PROPERTY)
      : (findPropertyKey(profileProps, ["Bought Items"]) ?? PROFILE_BOUGHT_ITEMS_PROPERTY);

    const existingProfileRelationIds = extractRelationIds(profileProps[relationPropKey]);
    const existingBoughtByIds = extractPeopleIds(
      findProperty(freshItemPage.properties, ["Bought by:"]),
    );

    if (
      !isCompanion &&
      (existingBoughtByIds.includes(notionUserId) || existingProfileRelationIds.includes(itemId))
    ) {
      return { status: "already_bought", item, profileName };
    }

    if (isShopItemOutOfStock(item)) {
      return { status: "out_of_stock", item, profileName };
    }

    if (item.deductible === null || item.deductible < 0) {
      return { status: "invalid_cost", item };
    }
    const deductible = item.deductible;

    const previousGold = extractNumber(findProperty(profileProps, ["Current Gold", "Gold"])) ?? 0;
    const previousDeductedGold = extractNumber(findProperty(profileProps, ["Deducted Gold"])) ?? 0;

    if (previousGold < deductible) {
      return {
        status: "insufficient_gold",
        item,
        profileName,
        currentGold: previousGold,
        requiredGold: deductible,
      };
    }

    const mergedProfileRelationIds = Array.from(new Set([...existingProfileRelationIds, itemId]));
    const mergedBoughtByIds = Array.from(new Set([...existingBoughtByIds, notionUserId]));
    const nextStock = item.stock !== null ? Math.max(0, item.stock - 1) : null;
    const shouldMarkOutOfStock =
      nextStock === 0 && !item.itemTypes.some((t) => t.trim().toLowerCase() === "out of stock");
    const nextItemTypes = shouldMarkOutOfStock
      ? [...item.itemTypes, "Out of Stock"]
      : item.itemTypes;

    const companionName = isCompanion ? deriveCompanionName(item.title) : undefined;
    const companionRarity = isCompanion ? getCompanionRarity(item) : undefined;
    const companionFeedingCost = isCompanion
      ? getCompanionFeedingCost(companionRarity!)
      : undefined;

    // Mirror performBadgeClaim: write Deducted Gold and let Notion's automation update Current Gold.
    const profileUpdate: NonNullable<UpdatePageParameters["properties"]> = {
      [relationPropKey]: {
        relation: mergedProfileRelationIds.map((id) => ({ id })),
      },
    };
    if (deductible > 0) {
      profileUpdate["Deducted Gold"] = { number: deductible };
    }

    await notion.pages.update({
      page_id: freshProfilePage.id,
      properties: profileUpdate,
    });

    const rollbackProfile = async () => {
      try {
        const rollbackUpdate: NonNullable<UpdatePageParameters["properties"]> = {
          [relationPropKey]: {
            relation: existingProfileRelationIds.map((id) => ({ id })),
          },
        };
        if (deductible > 0) {
          rollbackUpdate["Deducted Gold"] = { number: previousDeductedGold };
        }
        await notion.pages.update({
          page_id: freshProfilePage.id,
          properties: rollbackUpdate,
        });
      } catch (rollbackError) {
        console.error("Failed to roll back Haribot profile shop purchase update:", rollbackError);
      }
    };

    let companionPageId: string | undefined;
    let companionPageUrl: string | undefined;
    if (isCompanion) {
      try {
        const createdPage = await notion.pages.create({
          parent: { data_source_id: HARIBOT_COMPANIONS_DATA_SOURCE_ID },
          icon: { type: "emoji", emoji: "🐾" },
          properties: {
            Name: {
              title: [{ text: { content: `🐾 ${companionName}` } }],
            },
            Rarity: {
              rich_text: [{ text: { content: companionRarity! } }],
            },
            "Food Level": {
              number: COMPANION_INITIAL_FOOD_LEVEL,
            },
            "Feeding Cost": {
              rich_text: [{ text: { content: `🪙 ${companionFeedingCost} Gold` } }],
            },
            "Deductible Gold": {
              number: companionFeedingCost!,
            },
            "Owned by": {
              people: [{ id: notionUserId }],
            },
            Shop: {
              relation: [{ id: itemId }],
            },
          },
        });
        companionPageId = createdPage.id;
        if (isFullPage(createdPage)) {
          companionPageUrl = createdPage.url;
        }
      } catch (error) {
        await rollbackProfile();
        throw error;
      }
    }

    try {
      const shopUpdate: NonNullable<UpdatePageParameters["properties"]> = {
        "Bought by:": {
          people: mergedBoughtByIds.map((id) => ({ id })),
        },
      };
      if (nextStock !== null) {
        shopUpdate["Stock"] = { number: nextStock };
        if (shouldMarkOutOfStock) {
          shopUpdate["Item Type"] = {
            multi_select: nextItemTypes.map((name) => ({ name })),
          };
        }
      }

      await notion.pages.update({
        page_id: itemId,
        properties: shopUpdate,
      });
    } catch (error) {
      await rollbackProfile();
      if (companionPageId) {
        try {
          await notion.pages.update({
            page_id: companionPageId,
            archived: true,
          });
        } catch (archiveError) {
          console.error("Failed to archive rolled-back companion row:", archiveError);
        }
      }
      throw error;
    }

    shopCache.clear();
    leaderboardCache.clear();

    return {
      status: "ok",
      item: {
        ...item,
        boughtByIds: mergedBoughtByIds,
        stock: nextStock,
        itemTypes: nextItemTypes,
      },
      profileName,
      previousGold,
      deductedGold: item.deductible,
      remainingGold: previousGold - item.deductible,
      isCompanion,
      ...(companionPageId ? { companionPageId } : {}),
      ...(companionPageUrl ? { companionPageUrl } : {}),
      ...(companionName ? { companionName } : {}),
      ...(companionRarity ? { companionRarity } : {}),
      ...(companionFeedingCost !== undefined ? { companionFeedingCost } : {}),
    };
  });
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
