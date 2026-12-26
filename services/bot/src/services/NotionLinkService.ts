export interface NotionLink {
  discord_id: string;
  notion_user_id: string;
  notion_email: string | null;
  notion_name: string | null;
  workspace_id: string | null;
  workspace_name: string | null;
  verified: boolean;
  linked_at: string | null;
}

export interface NotionOAuthStartResponse {
  authorize_url: string;
  expires_in: number;
}

function getBackendConfig(): { baseUrl: string; apiToken: string } {
  const baseUrl = process.env.BACKEND_URL;
  const apiToken = process.env.API_TOKEN;
  if (!baseUrl) {
    throw new Error("Missing BACKEND_URL environment variable");
  }
  if (!apiToken) {
    throw new Error("`API_TOKEN` is not configured in `.env`.");
  }
  return { baseUrl, apiToken };
}

async function readErrorDetail(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { detail?: string };
    if (data?.detail) return data.detail;
  } catch {
    // Ignore non-JSON error body
  }
  return `Backend responded with HTTP ${res.status}.`;
}

export async function startNotionOAuth(discordId: string): Promise<NotionOAuthStartResponse> {
  const { baseUrl, apiToken } = getBackendConfig();
  const url = `${baseUrl}/api/auth/notion/start?discord_id=${encodeURIComponent(discordId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${apiToken}` },
  });

  if (!res.ok) {
    throw new Error(await readErrorDetail(res));
  }
  return (await res.json()) as NotionOAuthStartResponse;
}

export async function getLinkedNotionAccount(discordId: string): Promise<NotionLink | null> {
  const { baseUrl, apiToken } = getBackendConfig();
  const url = `${baseUrl}/api/notion/link/${encodeURIComponent(discordId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${apiToken}` },
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(await readErrorDetail(res));
  }
  return (await res.json()) as NotionLink;
}

export async function unlinkNotionAccount(discordId: string): Promise<boolean> {
  const { baseUrl, apiToken } = getBackendConfig();
  const url = `${baseUrl}/api/notion/link/${encodeURIComponent(discordId)}`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${apiToken}` },
  });

  if (res.status === 404) return false;
  if (!res.ok) {
    throw new Error(await readErrorDetail(res));
  }
  return true;
}
