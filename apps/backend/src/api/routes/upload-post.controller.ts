import { Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import {
  connectedAccounts,
  ensureUser,
  generateConnectUrl,
  getUser,
  profileUsernameForOrg,
} from '@gitroom/nestjs-libraries/integrations/social/upload-post.service';

// Custom white-label connect flow for Upload-Post (one profile per org). Fully authenticated:
//  1. GET /connect-url  -> ensure the org's profile, return the branded connect URL (frontend
//     navigates the browser there).
//  2. The customer links their own accounts on Upload-Post's hosted page, then returns to
//     /launches?uploadPost=connected.
//  3. POST /sync       -> read the profile's connected platforms and fan each one out into its own
//     Postiz Integration row (providerIdentifier 'upload-post'), so the calendar shows real
//     channels. Publishing then dispatches through UploadPostProvider.post().
@ApiTags('Integrations')
@Controller('/integrations/upload-post')
export class UploadPostController {
  constructor(private _integrationService: IntegrationService) {}

  @Get('/connect-url')
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  async connectUrl(@GetOrgFromRequest() org: Organization) {
    const username = profileUsernameForOrg(org.id);
    await ensureUser(username);

    const frontendUrl = process.env.FRONTEND_URL || '';
    const url = await generateConnectUrl(username, {
      redirectUrl: `${frontendUrl}/launches?uploadPost=connected`,
      logoImage: process.env.UPLOAD_POST_CONNECT_LOGO_URL || undefined,
      connectTitle: 'Connect your social accounts',
      connectDescription:
        'Eteya publishes to your channels for you. You can disconnect anytime.',
      redirectButtonText: 'Back to Eteya',
      language: 'en', // Upload-Post language enum is en|es|de|fr|pt (no sv)
    });

    return { url };
  }

  @Post('/sync')
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  async sync(@GetOrgFromRequest() org: Organization) {
    const username = profileUsernameForOrg(org.id);
    const profile = await getUser(username);
    const accounts = connectedAccounts(profile);

    const created: { platform: string; handle: string; id: string }[] = [];
    for (const account of accounts) {
      const integration = await this._integrationService.createOrUpdateIntegration(
        undefined, // additionalSettings
        false, // oneTimeToken
        org.id,
        `${account.displayName} (${account.platform})`,
        undefined, // picture (avatar re-upload skipped for now; channel uses default)
        'social',
        `${account.platform}:${account.handle}`, // internalId — unique per org
        'uploadpost', // providerIdentifier -> UploadPostProvider (hyphen-free: Temporal worker req.)
        '', // token (unused; auth lives on the Upload-Post profile)
        '', // refreshToken
        undefined, // expiresIn
        account.handle, // username
        false, // isBetweenSteps
        undefined, // refresh
        undefined, // timezone
        AuthService.fixedEncryption(
          JSON.stringify({
            via: 'upload-post',
            profile: username,
            platform: account.platform,
            handle: account.handle,
          })
        )
      );
      created.push({ platform: account.platform, handle: account.handle, id: integration.id });
    }

    return { connected: accounts.map((a) => a.platform), created };
  }
}
