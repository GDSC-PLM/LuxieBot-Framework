import { isFullPage, type Client as NotionClient } from "@notionhq/client";
import type { PageObjectResponse } from "@notionhq/client/build/src/api-endpoints";

export type NotionProperties = PageObjectResponse["properties"];
export type NotionProperty = NotionProperties[string];

type RichTextLike = Array<{
  type: string;
  plain_text: string;
  mention?: { type: string };
}>;

export interface TtlCache<T> {
  get(): T | null;
  set(value: T): void;
  clear(): void;
}

export function createTtlCache<T>(ttlMs: number): TtlCache<T> {
  let entry: { data: T; expiresAt: number } | null = null;
  return {
    get() {
      if (!entry || entry.expiresAt <= Date.now()) return null;
      return entry.data;
    },
    set(data: T) {
      entry = { data, expiresAt: Date.now() + ttlMs };
    },
    clear() {
      entry = null;
    },
  };
}

export async function queryAllPages(
  notion: NotionClient,
  dataSourceId: string,
): Promise<PageObjectResponse[]> {
  const pages: PageObjectResponse[] = [];
  let cursor: string | undefined;

  do {
    const data = await notion.dataSources.query({
      data_source_id: dataSourceId,
      page_size: 100,
      start_cursor: cursor,
    });

    for (const page of data.results) {
      if (isFullPage(page)) pages.push(page);
    }

    cursor = data.has_more ? (data.next_cursor ?? undefined) : undefined;
  } while (cursor);

  return pages;
}

export function findProperty(
  properties: NotionProperties,
  candidates: string[],
): NotionProperty | undefined {
  const entries = Object.entries(properties);
  for (const candidate of candidates) {
    const target = candidate.trim().toLowerCase();
    const match = entries.find(([key]) => key.trim().toLowerCase() === target);
    if (match) return match[1];
  }
  return undefined;
}

export function findPropertyKey(
  properties: NotionProperties,
  candidates: string[],
): string | undefined {
  const entries = Object.entries(properties);
  for (const candidate of candidates) {
    const target = candidate.trim().toLowerCase();
    const match = entries.find(([key]) => key.trim().toLowerCase() === target);
    if (match) return match[0];
  }
  return undefined;
}

function joinRichText(items: RichTextLike): string {
  return items
    .filter((item) => !(item.type === "mention" && item.mention?.type === "custom_emoji"))
    .map((item) => item.plain_text)
    .join("")
    .trim();
}

export function extractText(prop: NotionProperty | undefined): string {
  if (!prop) return "";
  switch (prop.type) {
    case "title":
      return joinRichText(prop.title);
    case "rich_text":
      return joinRichText(prop.rich_text);
    case "select":
      return prop.select?.name?.trim() ?? "";
    case "status":
      return prop.status?.name?.trim() ?? "";
    case "multi_select":
      return prop.multi_select
        .map((option) => option.name.trim())
        .filter(Boolean)
        .join(", ");
    case "formula":
      if (prop.formula.type === "string") return prop.formula.string?.trim() ?? "";
      if (prop.formula.type === "number" && prop.formula.number !== null) {
        return String(prop.formula.number);
      }
      return "";
    default:
      return "";
  }
}

export function extractNumber(prop: NotionProperty | undefined): number | null {
  if (!prop) return null;
  if (prop.type === "number") return prop.number;
  if (prop.type === "formula" && prop.formula.type === "number") return prop.formula.number;
  return null;
}

export function extractPeopleIds(prop: NotionProperty | undefined): string[] {
  if (!prop) return [];
  if (prop.type === "people") {
    return prop.people.map((person) => person.id);
  }
  if (prop.type === "created_by") {
    return [prop.created_by.id];
  }
  return [];
}

export function extractPeopleNames(prop: NotionProperty | undefined): string[] {
  if (!prop) return [];
  if (prop.type === "people") {
    return prop.people
      .map((person) => ("name" in person ? (person.name?.trim() ?? "") : ""))
      .filter(Boolean);
  }
  if (prop.type === "created_by" && "name" in prop.created_by) {
    const name = prop.created_by.name?.trim();
    return name ? [name] : [];
  }
  return [];
}

export function extractPersonName(prop: NotionProperty | undefined): string {
  return extractPeopleNames(prop)[0] ?? "";
}

export function extractRelationIds(prop: NotionProperty | undefined): string[] {
  if (!prop || prop.type !== "relation") return [];
  return prop.relation.map((rel) => rel.id);
}

export function extractMultiSelect(prop: NotionProperty | undefined): string[] {
  if (!prop) return [];
  if (prop.type === "multi_select") {
    return prop.multi_select.map((option) => option.name.trim()).filter(Boolean);
  }
  if (prop.type === "select" && prop.select?.name) {
    return [prop.select.name.trim()];
  }
  return [];
}

export function extractTitle(properties: NotionProperties, fallback = "Untitled"): string {
  for (const prop of Object.values(properties)) {
    if (prop.type === "title") {
      const text = extractText(prop);
      if (text) return text;
    }
  }
  return fallback;
}

export function extractFirstFileAsset(
  prop: NotionProperty | undefined,
): { url: string; expiryTime: string | null } | null {
  if (!prop || prop.type !== "files") return null;
  for (const file of prop.files) {
    if (file.type === "external" && file.external.url) {
      return { url: file.external.url, expiryTime: null };
    }
    if (file.type === "file" && file.file.url) {
      return { url: file.file.url, expiryTime: file.file.expiry_time ?? null };
    }
  }
  return null;
}
