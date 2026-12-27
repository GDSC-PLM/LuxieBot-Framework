import { describe, expect, test } from "bun:test";
import type { Client as NotionClient } from "@notionhq/client";
import {
  fetchProfileForNotionUser,
  fetchTodayCheckin,
  filterAndSortProfiles,
  filterExpiringQuests,
  filterQuests,
  findProfileForNotionUser,
  findQuest,
  getUniqueGuilds,
  hasUserCheckedIn,
  isQuestExpired,
  performDailyCheckin,
  type HaribotProfile,
  type HaribotQuest,
} from "@/services/haribot/HaribotService";
import {
  HARIBOT_CUSTOM_IDS,
  buildCheckinContainer,
  buildCheckinResultContainer,
  buildLeaderboardContainer,
  buildQuestBoardContainer,
  buildQuestDetailContainer,
} from "@/services/haribot/views";
import { resolvePaginationPage } from "@/utils/discordV2";

function makeQuest(overrides: Partial<HaribotQuest> = {}): HaribotQuest {
  return {
    id: "q-1",
    title: "Build Discord Bot",
    description: "Create a bot",
    difficulty: "Medium",
    xp: 100,
    gold: 50,
    rewardText: null,
    guilds: ["Tech Guild"],
    expiresAt: "2026-12-30",
    expiresAtTimestamp: null,
    claimedByIds: [],
    url: "https://notion.so/q-1",
    ...overrides,
  };
}

function makeProfile(overrides: Partial<HaribotProfile> = {}): HaribotProfile {
  return {
    id: "p-1",
    name: "Alice",
    rank: 1,
    xp: 100,
    gold: 20,
    mana: 5,
    guilds: ["Tech Guild"],
    notionUserIds: ["u-1"],
    recentQuestIds: [],
    dailyCheckinIds: [],
    url: "https://notion.so/p-1",
    ...overrides,
  };
}

describe("HaribotService pure helpers", () => {
  test("filterQuests filters by guild, difficulty, and claimed status", () => {
    const profile = makeProfile({
      notionUserIds: ["u-1"],
      recentQuestIds: ["q-rel"],
    });
    const quests = [
      makeQuest({ id: "q-ok", guilds: ["Tech Guild"], difficulty: "Easy" }),
      makeQuest({
        id: "q-guild",
        guilds: ["Design Guild"],
        difficulty: "Easy",
      }),
      makeQuest({ id: "q-diff", guilds: ["Tech Guild"], difficulty: "Hard" }),
      makeQuest({ id: "q-rel", guilds: ["Tech Guild"], difficulty: "Easy" }),
      makeQuest({
        id: "q-person",
        guilds: ["Tech Guild"],
        difficulty: "Easy",
        claimedByIds: ["u-1"],
      }),
    ];

    expect(
      filterQuests(quests, {
        guild: "tech guild",
        difficulty: "easy",
        notionUserId: "u-1",
        profile,
      }).map((q) => q.id),
    ).toEqual(["q-ok"]);

    expect(
      filterQuests(quests, {
        guild: "tech guild",
        difficulty: "easy",
        notionUserId: "u-1",
        profile: null,
      }).map((q) => q.id),
    ).toEqual(["q-ok", "q-rel"]);

    expect(
      filterQuests(quests, {
        guild: "tech guild",
        difficulty: "easy",
      }).map((q) => q.id),
    ).toEqual(["q-ok", "q-rel", "q-person"]);
  });

  test("isQuestExpired handles dates, timestamps, and null expirations", () => {
    // 2026-12-27T12:00:00+08:00
    const now = Date.parse("2026-12-27T04:00:00.000Z");
    const today = "2026-12-27";

    expect(isQuestExpired({ expiresAt: "2026-12-26", expiresAtTimestamp: null }, now, today)).toBe(
      true,
    );
    expect(
      isQuestExpired({ expiresAt: "2026-12-27", expiresAtTimestamp: now - 1 }, now, today),
    ).toBe(true);
    expect(
      isQuestExpired({ expiresAt: "2026-12-27", expiresAtTimestamp: now + 1 }, now, today),
    ).toBe(false);
    expect(isQuestExpired({ expiresAt: "2026-12-28", expiresAtTimestamp: null }, now, today)).toBe(
      false,
    );
    expect(isQuestExpired({ expiresAt: null, expiresAtTimestamp: null }, now, today)).toBe(false);
  });

  test("filterQuests supports expiredOnly and sorts expired quests most-recent first", () => {
    const now = Date.parse("2026-12-27T04:00:00.000Z");
    const quests = [
      makeQuest({
        id: "active-1",
        expiresAt: "2026-12-30",
        guilds: ["Tech Guild"],
      }),
      makeQuest({
        id: "exp-old",
        expiresAt: "2026-12-20",
        guilds: ["Tech Guild"],
      }),
      makeQuest({
        id: "exp-new",
        expiresAt: "2026-12-25",
        guilds: ["Tech Guild"],
      }),
      makeQuest({
        id: "exp-art",
        expiresAt: "2026-12-26",
        guilds: ["Art Guild"],
      }),
      makeQuest({ id: "no-exp", expiresAt: null, guilds: ["Tech Guild"] }),
    ];

    expect(
      filterQuests(quests, { expiredOnly: true, guild: "tech guild" }, now).map((q) => q.id),
    ).toEqual(["exp-new", "exp-old"]);

    expect(filterQuests(quests, { expiredOnly: false }, now).map((q) => q.id)).toEqual([
      "active-1",
      "no-exp",
    ]);
  });

  test("findQuest matches id, exact title, then substring", () => {
    const q1 = makeQuest({ id: "abc", title: "Ship API" });
    const q2 = makeQuest({ id: "def", title: "Ship" });
    const quests = [q1, q2];

    expect(findQuest(quests, "abc")).toBe(q1);
    expect(findQuest(quests, "ship")).toBe(q2);
    expect(findQuest(quests, "api")).toBe(q1);
    expect(findQuest(quests, "missing")).toBeNull();
  });

  test("filterExpiringQuests uses inclusive [today, today + withinDays] window", () => {
    const quests = [
      makeQuest({ id: "past", expiresAt: "2026-12-26" }),
      makeQuest({ id: "today", expiresAt: "2026-12-27" }),
      makeQuest({ id: "edge", expiresAt: "2026-12-30" }),
      makeQuest({ id: "later", expiresAt: "2026-12-31" }),
      makeQuest({ id: "none", expiresAt: null }),
    ];

    expect(filterExpiringQuests(quests, 3, "2026-12-27").map((q) => q.id)).toEqual([
      "today",
      "edge",
    ]);
  });

  test("filterAndSortProfiles respects guild filter and sort tie-breakers", () => {
    const alice = makeProfile({
      id: "a",
      name: "Alice",
      xp: 100,
      gold: 50,
      mana: 10,
    });
    const bob = makeProfile({
      id: "b",
      name: "Bob",
      xp: 200,
      gold: 50,
      mana: 30,
    });
    const cara = makeProfile({
      id: "c",
      name: "Cara",
      xp: 300,
      gold: 99,
      mana: 99,
      guilds: ["Art"],
    });

    expect(
      filterAndSortProfiles([alice, bob, cara], {
        guild: "tech guild",
        sort: "gold",
      }).map((p) => p.id),
    ).toEqual(["b", "a"]);
    expect(
      filterAndSortProfiles([alice, bob, cara], {
        guild: null,
        sort: "mana",
      }).map((p) => p.id),
    ).toEqual(["c", "b", "a"]);
    expect(
      filterAndSortProfiles([alice, bob, cara], {
        guild: null,
        sort: "xp",
      }).map((p) => p.id),
    ).toEqual(["c", "b", "a"]);
  });

  test("findProfileForNotionUser resolves profile matching notionUserId", () => {
    const alice = makeProfile({
      id: "p-a",
      name: "Alice",
      notionUserIds: ["u-a"],
    });
    const bob = makeProfile({
      id: "p-b",
      name: "Bob",
      notionUserIds: ["u-b1", "u-b2"],
    });
    const profiles = [alice, bob];

    expect(findProfileForNotionUser(profiles, "u-a")).toBe(alice);
    expect(findProfileForNotionUser(profiles, "u-b2")).toBe(bob);
    expect(findProfileForNotionUser(profiles, "u-missing")).toBeNull();
  });

  test("getUniqueGuilds deduplicates and sorts alphabetically", () => {
    expect(getUniqueGuilds([{ guilds: ["Web", "AI"] }, { guilds: ["AI", "Design"] }])).toEqual([
      "AI",
      "Design",
      "Web",
    ]);
  });

  test("hasUserCheckedIn matches direct user id, profile notionUserIds, and dailyCheckinIds", () => {
    const entry = {
      id: "entry-1",
      date: "2026-12-27",
      checkedInCount: 1,
      checkedInUserIds: ["u-checked"],
      url: "https://notion.so/entry-1",
    };

    expect(hasUserCheckedIn(entry, "u-checked")).toBe(true);
    expect(hasUserCheckedIn(entry, "u-other", null)).toBe(false);
    expect(
      hasUserCheckedIn(entry, "u-other", makeProfile({ notionUserIds: ["u-alt", "u-checked"] })),
    ).toBe(true);
    expect(
      hasUserCheckedIn(
        entry,
        "u-other",
        makeProfile({
          notionUserIds: ["u-other"],
          dailyCheckinIds: ["entry-1"],
        }),
      ),
    ).toBe(true);
    expect(
      hasUserCheckedIn(
        entry,
        "u-other",
        makeProfile({
          notionUserIds: ["u-other"],
          dailyCheckinIds: ["entry-old"],
        }),
      ),
    ).toBe(false);
  });

  test("fetchTodayCheckin and fetchProfileForNotionUser parse check-in fields including trailing nbsp key", async () => {
    const mockNotion = {
      dataSources: {
        async query(args: { filter: { property: string } }) {
          if (args.filter.property === "Date") {
            return {
              results: [
                {
                  object: "page",
                  id: "entry-42",
                  url: "https://notion.so/entry-42",
                  properties: {
                    Date: { type: "date", date: { start: "2026-12-27" } },
                    "Checked in": {
                      type: "people",
                      people: [{ id: "u-1" }, { id: "u-2" }],
                    },
                  },
                },
              ],
            };
          }

          return {
            results: [
              {
                object: "page",
                id: "prof-42",
                url: "https://notion.so/prof-42",
                properties: {
                  Name: {
                    type: "title",
                    title: [{ type: "text", plain_text: "Alice" }],
                  },
                  "Daily Check in\u00a0": {
                    type: "relation",
                    relation: [{ id: "entry-42" }],
                  },
                  Person: { type: "people", people: [{ id: "u-1" }] },
                },
              },
            ],
          };
        },
      },
    } as unknown as NotionClient;

    const entry = await fetchTodayCheckin(mockNotion, "2026-12-27");
    expect(entry).toEqual({
      id: "entry-42",
      date: "2026-12-27",
      checkedInCount: 2,
      checkedInUserIds: ["u-1", "u-2"],
      url: "https://notion.so/entry-42",
    });

    const profile = await fetchProfileForNotionUser(mockNotion, "u-1");
    expect(profile?.id).toBe("prof-42");
    expect(profile?.dailyCheckinIds).toEqual(["entry-42"]);
    expect(profile?.notionUserIds).toEqual(["u-1"]);
  });
});

describe("discordV2 and Haribot views", () => {
  test("resolvePaginationPage handles pagination buttons and returns null for unknown IDs", () => {
    expect(resolvePaginationPage("quests_first", "quests", 2, 4)).toBe(0);
    expect(resolvePaginationPage("quests_prev", "quests", 2, 4)).toBe(1);
    expect(resolvePaginationPage("quests_prev", "quests", 0, 4)).toBe(0);
    expect(resolvePaginationPage("quests_next", "quests", 2, 4)).toBe(3);
    expect(resolvePaginationPage("quests_next", "quests", 3, 4)).toBe(3);
    expect(resolvePaginationPage("quests_last", "quests", 0, 4)).toBe(3);
    expect(resolvePaginationPage("quests_back", "quests", 2, 4)).toBeNull();
    expect(resolvePaginationPage("leaderboard_next", "quests", 2, 4)).toBeNull();
  });

  test("buildLeaderboardContainer omits dangling separator when guilds is empty", () => {
    const container = buildLeaderboardContainer(
      [
        makeProfile({ name: "NoGuild", guilds: [] }),
        makeProfile({ id: "p-2", name: "WithGuild", guilds: ["Core"] }),
      ],
      0,
      { sort: "xp" },
    );
    const json = JSON.stringify(container.toJSON());

    expect(json).toContain("[NoGuild](https://notion.so/p-1)**\\n");
    expect(json).not.toContain("[NoGuild](https://notion.so/p-1)** |");
    expect(json).toContain("[WithGuild](https://notion.so/p-1)** | Core");
  });

  test("buildQuestBoardContainer renders hiddenFor label and claimed toggle button", () => {
    const hiding = JSON.stringify(
      buildQuestBoardContainer([makeQuest()], 0, {
        hiddenFor: "Alice",
        canToggleClaimed: true,
        hideClaimed: true,
      }).toJSON(),
    );
    expect(hiding).toContain("Hiding claimed for **Alice**");
    expect(hiding).toContain(HARIBOT_CUSTOM_IDS.boardToggleClaimed);
    expect(hiding).toContain("Show Claimed");

    const showing = JSON.stringify(
      buildQuestBoardContainer([makeQuest()], 0, {
        hiddenFor: null,
        canToggleClaimed: true,
        hideClaimed: false,
      }).toJSON(),
    );
    expect(showing).not.toContain("Hiding claimed for");
    expect(showing).toContain(HARIBOT_CUSTOM_IDS.boardToggleClaimed);
    expect(showing).toContain("Hide Claimed");

    const emptyWithToggle = JSON.stringify(
      buildQuestBoardContainer([], 0, {
        hiddenFor: "Alice",
        canToggleClaimed: true,
        hideClaimed: true,
      }).toJSON(),
    );
    expect(emptyWithToggle).toContain(HARIBOT_CUSTOM_IDS.boardToggleClaimed);
    expect(emptyWithToggle).toContain("Show Claimed");

    const unlinked = JSON.stringify(
      buildQuestBoardContainer([makeQuest()], 0, { hiddenFor: null }).toJSON(),
    );
    expect(unlinked).not.toContain("Hiding claimed for");
    expect(unlinked).not.toContain(HARIBOT_CUSTOM_IDS.boardToggleClaimed);

    const activeWithExpiredToggle = JSON.stringify(
      buildQuestBoardContainer([makeQuest()], 0, {
        canToggleExpired: true,
        showExpired: false,
      }).toJSON(),
    );
    expect(activeWithExpiredToggle).toContain(HARIBOT_CUSTOM_IDS.boardToggleExpired);
    expect(activeWithExpiredToggle).toContain("Show Expired");
    expect(activeWithExpiredToggle).not.toContain("**Expired Quests**");

    const expiredBoard = JSON.stringify(
      buildQuestBoardContainer([makeQuest({ expiresAt: "2020-01-15" })], 0, {
        canToggleExpired: true,
        showExpired: true,
      }).toJSON(),
    );
    expect(expiredBoard).toContain("**Expired Quests**");
    expect(expiredBoard).toContain(HARIBOT_CUSTOM_IDS.boardToggleExpired);
    expect(expiredBoard).toContain("Show Active");
    expect(expiredBoard).toContain("⌛ Expired (2020-01-15)");
    expect(expiredBoard).not.toContain("d left");

    const emptyExpired = JSON.stringify(
      buildQuestBoardContainer([], 0, {
        canToggleExpired: true,
        showExpired: true,
      }).toJSON(),
    );
    expect(emptyExpired).toContain("No expired quests match your filters right now.");
    expect(emptyExpired).toContain(HARIBOT_CUSTOM_IDS.boardToggleExpired);
    expect(emptyExpired).toContain("Show Active");

    const expiredDetail = JSON.stringify(
      buildQuestDetailContainer(makeQuest({ expiresAt: "2020-01-15" })).toJSON(),
    );
    expect(expiredDetail).toContain("⌛ Expired (2020-01-15)");
    expect(expiredDetail).not.toContain("⏳ ⌛");
  });

  test("buildCheckinContainer uses HARIBOT_CUSTOM_IDS.checkin", () => {
    const container = buildCheckinContainer({
      id: "entry-123",
      date: "2026-12-27",
      checkedInCount: 4,
      checkedInUserIds: ["u-1", "u-2", "u-3", "u-4"],
      url: "https://notion.so/entry-123",
    });
    const json = JSON.stringify(container.toJSON());
    expect(json).toContain(HARIBOT_CUSTOM_IDS.checkin("entry-123"));
  });

  test("buildCheckinResultContainer renders already checked in without a check-in button", () => {
    const container = buildCheckinResultContainer({
      status: "already_checked_in",
      profileName: "Alice",
      url: "https://notion.so/entry-123",
    });
    const json = JSON.stringify(container.toJSON());
    expect(json).toContain("## Already Checked In");
    expect(json).toContain("**Alice**");
    expect(json).not.toContain(HARIBOT_CUSTOM_IDS.checkinPrefix);
  });
});

describe("performDailyCheckin", () => {
  function createMockNotion(
    profiles: Record<
      string,
      {
        userId: string;
        name: string;
        xp: number;
        newlyObtainedXp?: number;
        relations: string[];
      }
    >,
    checkinPeople: string[],
  ) {
    let profileQueries = 0;
    let pageRetrieves = 0;
    const state = {
      profiles: structuredClone(profiles),
      checkinPeople: [...checkinPeople],
      failNextCheckinUpdate: false,
    };

    const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    const makeProfilePage = (pageId: string) => {
      const p = state.profiles[pageId]!;
      return {
        object: "page",
        id: pageId,
        url: `https://notion.so/${pageId}`,
        properties: {
          Name: {
            type: "title",
            title: [{ type: "text", plain_text: p.name }],
          },
          "Overall XP": { type: "number", number: p.xp },
          "Newly Obtained XP": {
            type: "number",
            number: p.newlyObtainedXp ?? 0,
          },
          "Daily Check in": {
            type: "relation",
            relation: p.relations.map((id) => ({ id })),
          },
          Person: { type: "people", people: [{ id: p.userId }] },
        },
      };
    };

    const makeCheckinPage = (pageId: string) => ({
      object: "page",
      id: pageId,
      url: `https://notion.so/${pageId}`,
      properties: {
        Date: { type: "date", date: { start: "2026-12-27" } },
        "Checked in": {
          type: "people",
          people: state.checkinPeople.map((id) => ({ id })),
        },
      },
    });

    const notion = {
      dataSources: {
        async query(args: { filter: { property: string; people?: { contains: string } } }) {
          profileQueries += 1;
          await delay(10);
          const targetUserId = args.filter.people?.contains;
          const match = Object.entries(state.profiles).find(([, p]) => p.userId === targetUserId);
          return { results: match ? [makeProfilePage(match[0])] : [] };
        },
      },
      pages: {
        async retrieve(args: { page_id: string }) {
          pageRetrieves += 1;
          await delay(10);
          if (args.page_id in state.profiles) {
            return makeProfilePage(args.page_id);
          }
          return makeCheckinPage(args.page_id);
        },
        async update(args: { page_id: string; properties: Record<string, any> }) {
          await delay(10);
          if (args.page_id in state.profiles) {
            const p = state.profiles[args.page_id]!;
            if ("Overall XP" in args.properties) {
              p.xp = args.properties["Overall XP"].number;
            }
            if ("Newly Obtained XP" in args.properties) {
              p.newlyObtainedXp = args.properties["Newly Obtained XP"].number;
            }
            if ("Daily Check in" in args.properties) {
              p.relations = args.properties["Daily Check in"].relation.map(
                (r: { id: string }) => r.id,
              );
            }
            return makeProfilePage(args.page_id);
          }

          if (state.failNextCheckinUpdate) {
            state.failNextCheckinUpdate = false;
            throw new Error("Simulated Notion write failure");
          }

          state.checkinPeople = args.properties["Checked in"].people.map(
            (person: { id: string }) => person.id,
          );
          return makeCheckinPage(args.page_id);
        },
      },
    };

    return {
      notion: notion as unknown as NotionClient,
      state,
      getCounts: () => ({ profileQueries, pageRetrieves }),
    };
  }

  test("queries profile once, skips redundant profile retrieve, and returns updated entry", async () => {
    const mock = createMockNotion(
      { "prof-1": { userId: "user-1", name: "Alice", xp: 50, relations: [] } },
      ["existing-user"],
    );

    const result = await performDailyCheckin(mock.notion, "entry-1", "user-1", "AliceFB");

    expect(mock.getCounts()).toEqual({ profileQueries: 1, pageRetrieves: 1 });
    expect(result).toEqual({
      status: "ok",
      profileName: "Alice",
      previousXp: 50,
      newXp: 60,
      totalCheckedIn: 2,
      url: "https://notion.so/entry-1",
      entry: {
        id: "entry-1",
        date: "2026-12-27",
        checkedInCount: 2,
        checkedInUserIds: ["existing-user", "user-1"],
        url: "https://notion.so/entry-1",
      },
    });
    // Notion owns adding Newly Obtained XP into Overall XP.
    expect(mock.state.profiles["prof-1"]?.xp).toBe(50);
    expect(mock.state.profiles["prof-1"]?.newlyObtainedXp).toBe(10);
  });

  test("serializes concurrent check-ins for the same entryId without losing updates", async () => {
    const mock = createMockNotion(
      {
        "prof-a": { userId: "user-a", name: "Alice", xp: 10, relations: [] },
        "prof-b": { userId: "user-b", name: "Bob", xp: 20, relations: [] },
      },
      ["existing-user"],
    );

    const [resA, resB] = await Promise.all([
      performDailyCheckin(mock.notion, "entry-concurrent", "user-a", "Alice"),
      performDailyCheckin(mock.notion, "entry-concurrent", "user-b", "Bob"),
    ]);

    expect(resA.status).toBe("ok");
    expect(resB.status).toBe("ok");
    expect(mock.state.checkinPeople).toEqual(["existing-user", "user-a", "user-b"]);
    if (resA.status === "ok" && resB.status === "ok") {
      expect(resA.totalCheckedIn).toBe(2);
      expect(resB.totalCheckedIn).toBe(3);
      expect(resB.entry.checkedInCount).toBe(3);
    }
  });

  test("does not poison subsequent check-ins when an earlier check-in fails", async () => {
    const mock = createMockNotion(
      {
        "prof-a": { userId: "user-a", name: "Alice", xp: 10, relations: [] },
        "prof-b": { userId: "user-b", name: "Bob", xp: 20, relations: [] },
      },
      [],
    );
    mock.state.failNextCheckinUpdate = true;

    const [first, second] = await Promise.allSettled([
      performDailyCheckin(mock.notion, "entry-retry", "user-a", "Alice"),
      performDailyCheckin(mock.notion, "entry-retry", "user-b", "Bob"),
    ]);

    expect(first.status).toBe("rejected");
    expect(second.status).toBe("fulfilled");
    // Alice's Newly Obtained XP rolled back cleanly, Bob's check-in succeeded.
    // Overall XP is not written directly because Notion owns adding Newly Obtained XP.
    expect(mock.state.profiles["prof-a"]?.xp).toBe(10);
    expect(mock.state.profiles["prof-a"]?.newlyObtainedXp).toBe(0);
    expect(mock.state.profiles["prof-b"]?.xp).toBe(20);
    expect(mock.state.profiles["prof-b"]?.newlyObtainedXp).toBe(10);
    expect(mock.state.checkinPeople).toEqual(["user-b"]);
  });
});
