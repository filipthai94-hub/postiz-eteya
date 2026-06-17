// Thin server-side client for the Upload-Post API (https://upload-post.com).
//
// Why this exists: Eteya's own platform OAuth apps are not verified, so customers cannot connect
// their own social accounts through Postiz' native providers. Upload-Post IS verified with the
// platforms, so we route connection + publishing for these channels through it. One Upload-Post
// "profile" (username) per Postiz organization; each platform the customer links becomes its own
// Postiz Integration row (see upload-post.controller.ts) so the calendar shows real channels.
//
// Field shapes verified against Upload-Post's official OpenAPI spec (docs.upload-post.com/openapi.json):
//  - Auth header: `Authorization: Apikey <key>`.
//  - Upload endpoints use field `user` (profile) + `platform[]` (array) + `title` (caption).
//  - Photos (`/api/upload_photos`, `photos[]`) are BINARY ONLY — no remote-URL field — so we fetch
//    the image and upload the bytes. Video (`/api/upload`, `video`) accepts a public URL.
//  - `social_accounts` is returned inconsistently (object map vs array), so we normalize both.
//  - Per-platform required fields (verified): Facebook needs `facebook_page_id` (auto only when a
//    single page is connected) — we fetch it via /facebook/pages and pass it. Instagram (default
//    media_type IMAGE/REELS) and TikTok (default privacy) work without extra fields.

const DEFAULT_BASE_URL = 'https://api.upload-post.com';

export type UploadPostSocialAccount = {
  username?: string;
  display_name?: string;
  social_images?: string;
};

type SocialAccountArrayItem = {
  platform: string;
  username?: string;
  display_name?: string;
  social_images?: string;
  is_connected?: boolean;
};

export type UploadPostProfile = {
  username: string;
  created_at?: string;
  social_accounts:
    | Record<string, UploadPostSocialAccount | null | ''>
    | SocialAccountArrayItem[];
};

export type ConnectedAccount = {
  platform: string;
  handle: string;
  displayName: string;
  image?: string;
};

export type FacebookPage = {
  id: string;
  name?: string;
  picture?: string | null;
  account_id?: string;
};

export type GenerateConnectUrlOptions = {
  redirectUrl?: string;
  logoImage?: string;
  connectTitle?: string;
  connectDescription?: string;
  redirectButtonText?: string;
  platforms?: string[];
  language?: string;
};

export type UploadPlatformResult = {
  platform: string;
  status?: string;
  success?: boolean;
  post_url?: string | null;
  post_id?: string;
  platform_post_id?: string | null;
  error?: string;
  error_message?: string;
  error_code?: string;
};

function baseUrl(): string {
  return (process.env.UPLOAD_POST_API_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

function apiKey(): string {
  const key = process.env.UPLOAD_POST_API_KEY;
  if (!key) {
    throw new Error('Missing UPLOAD_POST_API_KEY environment variable');
  }
  return key;
}

function authHeaders(): Record<string, string> {
  return { Authorization: `Apikey ${apiKey()}` };
}

async function asJson<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

/** Stable Upload-Post profile name for a Postiz organization. */
export function profileUsernameForOrg(orgId: string): string {
  return `eteya-${orgId}`;
}

/**
 * Ensure a profile exists for the given username (one per Postiz org). Idempotent: a re-create of
 * an existing profile is treated as success, confirmed via read-back.
 */
export async function ensureUser(username: string): Promise<void> {
  const response = await fetch(`${baseUrl()}/api/uploadposts/users`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });

  if (response.ok) return;

  const existing = await getUser(username);
  if (existing) return;

  throw new Error(`Upload-Post: failed to create profile (status ${response.status})`);
}

/** Fetch a profile incl. per-platform connection state. Returns null when it does not exist. */
export async function getUser(username: string): Promise<UploadPostProfile | null> {
  const response = await fetch(
    `${baseUrl()}/api/uploadposts/users/${encodeURIComponent(username)}`,
    { headers: authHeaders() }
  );

  if (!response.ok) return null;
  const data = await asJson<{ profile?: UploadPostProfile }>(response);
  return data?.profile ?? null;
}

/** Facebook Pages connected to a profile. The page id is required as `facebook_page_id` on posts. */
export async function getFacebookPages(username: string): Promise<FacebookPage[]> {
  const response = await fetch(
    `${baseUrl()}/api/uploadposts/facebook/pages?profile=${encodeURIComponent(username)}`,
    { headers: authHeaders() }
  );
  if (!response.ok) return [];
  const data = await asJson<{ pages?: FacebookPage[] }>(response);
  return data?.pages ?? [];
}

/**
 * Generate a single-use, white-label connect URL the customer visits to link their own accounts.
 * Branding (logo, title, redirect) is passed per call so the page reads as Eteya, not Upload-Post.
 */
export async function generateConnectUrl(
  username: string,
  options: GenerateConnectUrlOptions = {}
): Promise<string> {
  const body: Record<string, unknown> = { username };
  if (options.redirectUrl) body.redirect_url = options.redirectUrl;
  if (options.logoImage) body.logo_image = options.logoImage;
  if (options.connectTitle) body.connect_title = options.connectTitle;
  if (options.connectDescription) body.connect_description = options.connectDescription;
  if (options.redirectButtonText) body.redirect_button_text = options.redirectButtonText;
  if (options.platforms?.length) body.platforms = options.platforms;
  if (options.language) body.language = options.language; // enum: en|es|de|fr|pt (NOT sv)

  const response = await fetch(`${baseUrl()}/api/uploadposts/users/generate-jwt`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const data = await asJson<{ access_url?: string }>(response);
  if (!response.ok || !data?.access_url) {
    throw new Error(`Upload-Post: failed to generate connect URL (status ${response.status})`);
  }
  return data.access_url;
}

/** Normalize a profile's connected accounts across both shapes Upload-Post may return. */
export function connectedAccounts(profile: UploadPostProfile | null): ConnectedAccount[] {
  const sa = profile?.social_accounts;
  if (!sa) return [];

  if (Array.isArray(sa)) {
    return sa
      .filter((a) => a && a.platform && (a.is_connected ?? true))
      .map((a) => ({
        platform: String(a.platform),
        handle: a.username || a.platform,
        displayName: a.display_name || a.username || a.platform,
        image: a.social_images,
      }));
  }

  return Object.entries(sa)
    .filter(([, value]) => value !== null && value !== '' && typeof value === 'object')
    .map(([platform, value]) => {
      const account = value as UploadPostSocialAccount;
      return {
        platform,
        handle: account.username || platform,
        displayName: account.display_name || account.username || platform,
        image: account.social_images,
      };
    });
}

/** Platform keys that currently have a linked account. */
export function connectedPlatforms(profile: UploadPostProfile | null): string[] {
  return connectedAccounts(profile).map((a) => a.platform);
}

function commonForm(
  user: string,
  platform: string,
  caption: string,
  description?: string,
  extra?: Record<string, string>
): FormData {
  const form = new FormData();
  form.append('user', user);
  form.append('platform[]', platform);
  form.append('title', caption ?? '');
  if (description) form.append('description', description);
  // Always async so the upload returns a request_id immediately and we poll status, instead of
  // blocking the publish request while the platform processes the post.
  form.append('async_upload', 'true');
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (value) form.append(key, value);
  }
  return form;
}

async function postForm(
  path: string,
  form: FormData
): Promise<{ requestId: string | null; status: number }> {
  const response = await fetch(`${baseUrl()}${path}`, {
    method: 'POST',
    headers: authHeaders(), // do NOT set Content-Type; FormData sets the multipart boundary
    body: form,
  });
  const data = await asJson<{ request_id?: string }>(response);
  if (!response.ok) {
    throw new Error(`Upload-Post: upload failed (status ${response.status})`);
  }
  return { requestId: data?.request_id ?? null, status: response.status };
}

export async function uploadText(
  user: string,
  platform: string,
  caption: string,
  description?: string,
  extra?: Record<string, string>
) {
  return postForm('/api/upload_text', commonForm(user, platform, caption, description, extra));
}

/**
 * The photos endpoint accepts BINARY files only (no remote-URL field per the OpenAPI spec), so we
 * fetch each Postiz media URL and upload the bytes as `photos[]`. Multiple photos -> Instagram
 * auto-detects a carousel (no CAROUSEL field exists).
 */
export async function uploadPhotos(
  user: string,
  platform: string,
  caption: string,
  photoUrls: string[],
  extra?: Record<string, string>
) {
  const form = commonForm(user, platform, caption, undefined, extra);
  for (const url of photoUrls) {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Upload-Post: could not fetch image ${url} (status ${res.status})`);
    }
    const blob = await res.blob();
    const filename = url.split('/').pop()?.split('?')[0] || 'image.jpg';
    form.append('photos[]', blob, filename);
  }
  return postForm('/api/upload_photos', form);
}

export async function uploadVideo(
  user: string,
  platform: string,
  caption: string,
  videoUrl: string,
  extra?: Record<string, string>
) {
  const form = commonForm(user, platform, caption, undefined, extra);
  // Upload the video as BINARY, not as a URL. The /api/upload `video` field accepts both, but when
  // given a URL Upload-Post downloads it SYNCHRONOUSLY before returning the request_id — for a real
  // video that routinely exceeds their gateway timeout and returns 504. Sending the bytes ourselves
  // (exactly like the photos endpoint) lets async_upload return a request_id immediately.
  const res = await fetch(videoUrl);
  if (!res.ok) {
    throw new Error(`Upload-Post: could not fetch video ${videoUrl} (status ${res.status})`);
  }
  const blob = await res.blob();
  const filename = videoUrl.split('/').pop()?.split('?')[0] || 'video.mp4';
  form.append('video', blob, filename);
  return postForm('/api/upload', form);
}

/**
 * Poll publish status for a request. Distinguishes three states the caller must act on differently:
 *  - failed:        a terminal FAILED/ERROR (overall or per-platform) or a per-platform error field.
 *  - done+!failed:  a terminal SUCCESS (post_url/post_id present, or COMPLETED/SUCCESS/DONE status).
 *  - !done:         still processing (incl. transient HTTP errors / unparseable bodies) -> keep polling.
 * NOTE: a non-terminal status row (e.g. 'processing') no longer counts as done — we only stop on a
 * real success or failure, so we never report success while the platform is still working.
 */
export async function getStatus(
  requestId: string,
  platform: string
): Promise<{ done: boolean; failed: boolean; result?: UploadPlatformResult }> {
  const response = await fetch(
    `${baseUrl()}/api/uploadposts/status?request_id=${encodeURIComponent(requestId)}`,
    { headers: authHeaders() }
  );
  if (!response.ok) return { done: false, failed: false };

  const data = await asJson<{
    status?: string;
    completed?: number;
    total?: number;
    results?: UploadPlatformResult[];
    platforms?: UploadPlatformResult[];
    result?: UploadPlatformResult[];
  }>(response);
  // The live API returns the per-platform array under `results`; the overall `status:"completed"`
  // only means the request finished PROCESSING — the per-platform `success` flag is authoritative
  // (e.g. status:"completed" + results[0].success:false + error_message on a rejected TikTok video).
  const list = data?.results || data?.platforms || data?.result || [];
  const result = list.find((p) => p.platform === platform) || list[0];
  const overall = (data?.status || '').toUpperCase();
  const perPlatform = (result?.status || '').toUpperCase();

  // A bare success:false is NOT a failure — it just means "not done yet" (e.g. status:"queued",
  // attempts:0, before TikTok has processed it). Only treat it as failed on an explicit error field
  // or a terminal FAILED/ERROR status; otherwise keep polling until the platform reports real
  // success (post_url / platform_post_id / success:true) or a real error.
  const failed =
    ['FAILED', 'ERROR'].includes(overall) ||
    ['FAILED', 'ERROR'].includes(perPlatform) ||
    !!result?.error_message ||
    !!result?.error_code ||
    !!result?.error;
  const succeeded =
    result?.success === true ||
    !!result?.post_url ||
    !!result?.platform_post_id;

  return { done: failed || succeeded, failed, result };
}
