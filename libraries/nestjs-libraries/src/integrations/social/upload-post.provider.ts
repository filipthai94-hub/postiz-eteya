import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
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
const STATUS_POLL_MAX_TRIES = 12; // ~60s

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

    const images = (firstPost.media || []).filter((m) => m.type !== 'video');
    const videos = (firstPost.media || []).filter((m) => m.type === 'video');

    // Per-platform required fields (verified vs OpenAPI). Facebook posts target a Page, so we must
    // supply facebook_page_id (auto-detect only covers the single-page case). Instagram (default
    // media_type IMAGE/REELS) and TikTok (default privacy) need no extra fields here.
    const extra: Record<string, string> = {};
    if (platform === 'facebook') {
      const pages = await getFacebookPages(profile);
      if (pages[0]?.id) extra.facebook_page_id = pages[0].id;
    }

    const { requestId } = videos.length
      ? await uploadVideo(profile, platform, caption, videos[0].path, extra)
      : images.length
      ? await uploadPhotos(profile, platform, caption, images.map((m) => m.path), extra)
      : await uploadText(profile, platform, caption, undefined, extra);

    // Upload-Post publishes asynchronously; poll briefly for the live post URL.
    let releaseURL = '';
    let postId = requestId || '';
    if (requestId) {
      for (let i = 0; i < STATUS_POLL_MAX_TRIES; i++) {
        const { done, result } = await getStatus(requestId, platform);
        if (result?.post_url) releaseURL = result.post_url;
        if (result?.post_id) postId = result.post_id;
        if (done) break;
        await timer(STATUS_POLL_INTERVAL_MS);
      }
    }

    return [
      {
        id: firstPost.id,
        postId,
        releaseURL,
        status: 'completed',
      },
    ];
  }
}
