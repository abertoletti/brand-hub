import {
  AnalyticsData,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import {
  authorizedPage,
  linkedinApp,
  linkedinVersion,
  organization,
  pageAccess,
} from './linkedin.client';
import { LinkedinProvider } from '@gitroom/nestjs-libraries/integrations/social/linkedin.provider';
import { pageStats } from './linkedin.metrics';
import { Integration } from '@prisma/client';
import { Plug } from '@gitroom/helpers/decorators/plug.decorator';
import { timer } from '@gitroom/helpers/utils/timer';
import { Rules } from '@gitroom/nestjs-libraries/chat/rules.description.decorator';
import { DashboardFunction } from '@gitroom/nestjs-libraries/integrations/dashboard.function.decorator';
import {
  BadBody,
  NotEnoughScopes,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';

@Rules(
  'LinkedIn can have maximum one attachment when selecting video, when choosing a carousel on LinkedIn minimum amount of attachment must be two, and only pictures, if uploading a video, LinkedIn can have only one attachment',
)
export class LinkedinPageProvider
  extends LinkedinProvider
  implements SocialProvider
{
  override identifier = 'linkedin-page';
  override name = 'LinkedIn · Pagina aziendale';
  override isBetweenSteps = true;
  pageRequiredToPost = true;
  override refreshWait = true;
  override maxConcurrentJob = 2; // LinkedIn Page has professional posting limits
  override scopes = linkedinApp('linkedin-page').scopes;

  protected override async identity(token: string) {
    // No member profile or permission to post as the member is needed.
    const { memberId, ids } = await pageAccess(token);
    if (!ids.length)
      throw new NotEnoughScopes(
        'Nessuna Pagina LinkedIn disponibile. Verifica di essere amministratore o amministratore dei contenuti.',
      );
    return {
      id: 'linkedin-page_' + memberId,
      name: 'Pagine LinkedIn',
      username: '',
      picture: '',
    };
  }

  override async addComment(
    integration: Integration,
    originalIntegration: Integration,
    postId: string,
    information: any,
  ) {
    return super.addComment(
      integration,
      originalIntegration,
      postId,
      information,
      false,
    );
  }

  override async repostPostUsers(
    integration: Integration,
    originalIntegration: Integration,
    postId: string,
    information: any,
  ) {
    return super.repostPostUsers(
      integration,
      originalIntegration,
      postId,
      information,
      false,
    );
  }

  @DashboardFunction()
  async companies(accessToken: string) {
    const { ids } = await pageAccess(accessToken);
    return Promise.all(ids.map((id) => organization(accessToken, id)));
  }

  async reConnect(id: string, requiredId: string, accessToken: string) {
    const { name, picture, username } = await authorizedPage(
      accessToken,
      requiredId,
    );
    return { id: requiredId, name, picture, username, accessToken };
  }

  async fetchPageInformation(accessToken: string, params: { page: string }) {
    const page = await authorizedPage(accessToken, params?.page);
    return { ...page, access_token: accessToken };
  }

  // Organization ids are numeric, the member id and its placeholder are not.
  isPageId(internalId: string) {
    return /^[1-9]\d*$/.test(internalId);
  }

  // A channel that never finished the page step still carries the member id
  // (or its placeholder) from authenticate(), not an organization id.
  private checkPageId(id: string, integration: Integration) {
    if (integration?.inBetweenSteps || !this.isPageId(id)) {
      throw new BadBody(
        this.identifier,
        '{}',
        JSON.stringify({ id }),
        'This channel is not linked to a LinkedIn page. Please finish connecting it and select a page.',
      );
    }
  }

  override async post(
    id: string,
    accessToken: string,
    postDetails: PostDetails[],
    integration: Integration,
  ): Promise<PostResponse[]> {
    this.checkPageId(id, integration);
    return super.post(id, accessToken, postDetails, integration, 'company');
  }

  // checkPostStatus / finalizePost are inherited as-is: the company context
  // travels inside pendingData (postType), set here once.
  override async postPending(
    id: string,
    accessToken: string,
    postDetails: PostDetails[],
    integration: Integration,
  ): Promise<PostResponse[]> {
    this.checkPageId(id, integration);
    return super.postPending(
      id,
      accessToken,
      postDetails,
      integration,
      'company',
    );
  }

  override async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails[],
    integration: Integration,
  ): Promise<PostResponse[]> {
    this.checkPageId(id, integration);
    return super.comment(
      id,
      postId,
      lastCommentId,
      accessToken,
      postDetails,
      integration,
      'company',
    );
  }

  override async analytics(
    id: string,
    token: string,
    days: number,
  ): Promise<AnalyticsData[]> {
    return pageStats(id, token, days);
  }

  override async postAnalytics(
    id: string,
    token: string,
    postId: string,
    days: number,
  ): Promise<AnalyticsData[]> {
    return pageStats(id, token, days, postId);
  }

  @Plug({
    identifier: 'linkedin-page-autoRepostPost',
    title: 'Auto Repost Posts',
    description:
      'When a post reached a certain number of likes, repost it to increase engagement (1 week old posts)',
    runEveryMilliseconds: 21600000,
    totalRuns: 3,
    fields: [
      {
        name: 'likesAmount',
        type: 'number',
        placeholder: 'Amount of likes',
        description: 'The amount of likes to trigger the repost',
        validation: /^\d+$/,
      },
    ],
  })
  async autoRepostPost(
    integration: Integration,
    id: string,
    fields: { likesAmount: string },
  ) {
    const {
      likesSummary: { totalLikes },
    } = await (
      await this.fetch(
        `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(id)}`,
        {
          method: 'GET',
          headers: {
            'X-Restli-Protocol-Version': '2.0.0',
            'Content-Type': 'application/json',
            'LinkedIn-Version': linkedinVersion,
            Authorization: `Bearer ${integration.token}`,
          },
        },
      )
    ).json();

    if (totalLikes >= +fields.likesAmount) {
      await timer(2000);
      await this.fetch(`https://api.linkedin.com/rest/posts`, {
        body: JSON.stringify({
          author: `urn:li:organization:${integration.internalId}`,
          commentary: '',
          visibility: 'PUBLIC',
          distribution: {
            feedDistribution: 'MAIN_FEED',
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          lifecycleState: 'PUBLISHED',
          isReshareDisabledByAuthor: false,
          reshareContext: {
            parent: id,
          },
        }),
        method: 'POST',
        headers: {
          'X-Restli-Protocol-Version': '2.0.0',
          'Content-Type': 'application/json',
          'LinkedIn-Version': linkedinVersion,
          Authorization: `Bearer ${integration.token}`,
        },
      });
      return true;
    }

    return false;
  }

  @Plug({
    identifier: 'linkedin-page-autoPlugPost',
    title: 'Auto plug post',
    description:
      'When a post reached a certain number of likes, add another post to it so you followers get a notification about your promotion',
    runEveryMilliseconds: 21600000,
    totalRuns: 3,
    fields: [
      {
        name: 'likesAmount',
        type: 'number',
        placeholder: 'Amount of likes',
        description: 'The amount of likes to trigger the repost',
        validation: /^\d+$/,
      },
      {
        name: 'post',
        type: 'richtext',
        placeholder: 'Post to plug',
        description: 'Message content to plug',
        validation: /^[\s\S]{3,}$/g,
      },
    ],
  })
  async autoPlugPost(
    integration: Integration,
    id: string,
    fields: { likesAmount: string; post: string },
  ) {
    const {
      likesSummary: { totalLikes },
    } = await (
      await this.fetch(
        `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(id)}`,
        {
          method: 'GET',
          headers: {
            'X-Restli-Protocol-Version': '2.0.0',
            'Content-Type': 'application/json',
            'LinkedIn-Version': linkedinVersion,
            Authorization: `Bearer ${integration.token}`,
          },
        },
      )
    ).json();

    if (totalLikes >= fields.likesAmount) {
      await timer(2000);
      await this.fetch(
        `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(
          id,
        )}/comments`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'LinkedIn-Version': linkedinVersion,
            'X-Restli-Protocol-Version': '2.0.0',
            Authorization: `Bearer ${integration.token}`,
          },
          body: JSON.stringify({
            actor: `urn:li:organization:${integration.internalId}`,
            object: id,
            message: {
              text: this.fixText(fields.post),
            },
          }),
        },
      );
      return true;
    }

    return false;
  }
}
