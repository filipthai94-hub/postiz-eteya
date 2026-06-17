import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { BadBody, SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { Integration } from '@prisma/client';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { timer } from '@gitroom/helpers/utils/timer';
import {
  getFacebookPages,
  getStatus,
  uploadPhotos,
  uploadText,
  uploadVideo,
} from '@gitroom/nestjs-libraries/integrations/social/upload-post.service';

// What this provider stores in Integration.customInstanceDetails (AES-encrypted, like Bluesky):
//   { via: 'upload-post', profile: 'eteya-<orgId>', platform: 'instagram', handle: '<account>' }
// Connection itself happens via the white-label flow in upload-post.controller.ts (which creates
// these Integration rows), so generateAuthUrl/authenticate here are stubs — the standard channel
// grid is not the entry point.
type UploadPostInstanceDetails = {
  via: 'upload-post';
  profile: string;
  platform: string;
  handle?: string;
};

const STATUS_POLL_INTERVAL_MS = 5000;
const STATUS_POLL_MAX_TRIES = 48; // ~4 min, well within the 10-min Temporal activity budget

export class UploadPostProvider extends SocialAbstract implements SocialProvider {
  // NOTE: identifier must be hyphen-free. The Temporal worker registry
  // (temporal.module.ts) filters out any provider whose identifier contains '-', so a hyphenated
  // id would never get a publish worker. 'uploadpost' -> its own task queue.
  identifier = 'uploadpost';
  name = 'Eteya (Upload-Post)';
  isBetweenSteps = false;
  scopes = [] as string[];
  editor = 'normal' as const;
  toolTip =
    'Koppla kundens egna konton via Eteya — verifierat genom Upload-Post (ingen egen app-granskning).';

  maxLength() {
    // Generous default; Upload-Post adapts/truncates per platform.
    return 5000;
  }

  // Connection is handled by the custom white-label flow, not the standard OAuth grid.
  async generateAuthUrl() {
    const state = makeId(6);
    return { url: state, codeVerifier: makeId(10), state };
  }

  async authenticate(): Promise<AuthTokenDetails | string> {
    return 'Anslut via "Koppla konton via Eteya" istället för kanal-listan.';
  }

  async refreshToken(): Promise<AuthTokenDetails> {
    return {
      refreshToken: '',
      expiresIn: 0,
      accessToken: '',
      id: '',
      name: '',
      picture: '',
      username: '',
    };
  }

  async post(
    id: string,
    accessToken: string,
    postDetails: PostDetails[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const details = JSON.parse(
      AuthService.fixedDecryption(integration.customInstanceDetails!)
    ) as UploadPostInstanceDetails;
    const { profile, platform } = details;

    const [firstPost] = postDetails;
    const caption = firstPost.message;

    // Detect video by file EXTENSION, never by media.type: PostsService.updateMedia hardcodes
    // type:'image' on every item, so trusting m.type would route every video to the photos endpoint
    // and never reach /api/upload. (All native providers detect video via the path for this reason.)
    const isVideo = (m: any) =>
      /\.(mp4|mov|m4v|webm|qt)(\?|$)/i.test(String(m?.path || m?.url || ''));

    // updateMedia attaches a PUBLIC .url (FRONTEND_URL-based) next to the server-local .path.
    // Upload-Post's external servers fetch video by URL, and our photo upload fetch()es the bytes
    // server-side — both need the public URL, never the local filesystem .path.
    const publicUrl = (m: any): string => String(m?.url || m?.path || '');

    const media = (firstPost.media || []) as any[];
    const videos = media.filter(isVideo);
    const images = media.filter((m) => !isVideo(m));

    // Per-platform required fields (verified vs OpenAPI). Facebook posts target a Page, so we must
    // supply facebook_page_id (auto-detect only covers the single-page case).
    const extra: Record<string, string> = {};
    if (platform === 'facebook') {
      const pages = await getFacebookPages(profile);
      if (pages[0]?.id) extra.facebook_page_id = pages[0].id;
    }
    if (platform === 'tiktok') {
      // TikTok direct posts require an explicit privacy level. Upload-Post is an audited client,
      // so public posting is allowed; matches the native TikTok provider's default.
      extra.privacy_level = 'PUBLIC_TO_EVERYONE';
    }

    // Fail fast (and visibly) if the video URL is not a public http(s) URL Upload-Post can fetch.
    if (videos.length && !/^https?:\/\//i.test(publicUrl(videos[0]))) {
      throw new BadBody(
        'uploadpost',
        JSON.stringify({ videoUrl: publicUrl(videos[0]) }),
        {} as any,
        `Upload-Post: video-URL måste vara en publik http(s)-URL (fick: ${
          publicUrl(videos[0]) || 'tom'
        })`
      );
    }

    let requestId: string | null = null;
    try {
      ({ requestId } = videos.length
        ? await uploadVideo(profile, platform, caption, publicUrl(videos[0]), extra)
        : images.length
        ? await uploadPhotos(profile, platform, caption, images.map(publicUrl), extra)
        : await uploadText(profile, platform, caption, undefined, extra));
    } catch (e: any) {
      // Make upload failures NON-retryable (BadBody): a Temporal retry would re-run the upload
      // and could create a duplicate post if the platform already received the first attempt.
      throw new BadBody(
        'uploadpost',
        '{}',
        {} as any,
        `Upload-Post: uppladdningen misslyckades — ${e?.message || String(e)}`
      );
    }

    if (!requestId) {
      throw new BadBody(
        'uploadpost',
        '{}',
        {} as any,
        'Upload-Post returnerade inget request_id (uppladdningen accepterades inte)'
      );
    }

    // Upload-Post publishes asynchronously; poll until a terminal status. BadBody is NON-retryable,
    // so throwing on a CONFIRMED failure marks the post ERROR without a Temporal retry — i.e. without
    // re-uploading and creating a duplicate. On timeout we report success optimistically (the upload
    // was accepted; the platform is still processing) rather than risk a false ERROR on a slow post.
    let releaseURL = '';
    let postId = '';
    for (let i = 0; i < STATUS_POLL_MAX_TRIES; i++) {
      const { done, failed, result } = await getStatus(requestId, platform);
      if (result?.post_url) releaseURL = result.post_url;
      const confirmedId = result?.platform_post_id || result?.post_id;
      if (confirmedId) postId = confirmedId;
      if (failed) {
        throw new BadBody(
          'uploadpost',
          JSON.stringify(result || {}),
          {} as any,
          result?.error_message ||
            result?.error ||
            `Upload-Post: publiceringen till ${platform} misslyckades`
        );
      }
      if (done) break;
      await timer(STATUS_POLL_INTERVAL_MS);
    }

    return [
      {
        id: firstPost.id,
        postId: postId || requestId,
        releaseURL,
        status: 'completed',
      },
    ];
  }
}
