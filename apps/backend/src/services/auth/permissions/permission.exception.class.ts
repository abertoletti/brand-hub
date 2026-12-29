import { HttpException, HttpStatus } from '@nestjs/common';

export enum Sections {
  CHANNEL = 'channel',
  PAID_CHANNEL = 'paid_channel',
  POSTS_PER_MONTH = 'posts_per_month',
  METERED_POSTS = 'metered_posts',
  VIDEOS_PER_MONTH = 'videos_per_month',
  CLIPPING_MINUTES = 'clipping_minutes',
  TEAM_MEMBERS = 'team_members',
  COMMUNITY_FEATURES = 'community_features',
  FEATURED_BY_GITROOM = 'featured_by_gitroom',
  AI = 'ai',
  IMPORT_FROM_CHANNELS = 'import_from_channels',
  ADMIN = 'admin',
  WEBHOOKS = 'webhooks',
}

export enum AuthorizationActions {
  Create = 'create',
  Read = 'read',
  Update = 'update',
  Delete = 'delete',
}

const getErrorMessage = (error: {
  section: Sections;
  action: AuthorizationActions;
}) => {
  switch (error.section) {
    case Sections.POSTS_PER_MONTH:
      switch (error.action) {
        default:
          return 'You have reached the maximum number of posts for your subscription. Please upgrade your subscription to add more posts.';
      }
    case Sections.CHANNEL:
      switch (error.action) {
        default:
          return 'You have reached the maximum number of channels for your subscription. Please upgrade your subscription to add more channels.';
      }
    case Sections.METERED_POSTS:
      switch (error.action) {
        default:
          return 'Your subscription does not have enough posts left on this channel for that month. A post with a link counts as more than one. Please buy a pack of posts or upgrade your subscription.';
      }
    case Sections.PAID_CHANNEL:
      switch (error.action) {
        default:
          return 'This channel is not included in the free plan. Please upgrade your subscription to connect it.';
      }
    case Sections.TEAM_MEMBERS:
      switch (error.action) {
        default:
          return 'You have reached the maximum number of people for your subscription. Please upgrade your subscription to invite more people.';
      }
    case Sections.AI:
      switch (error.action) {
        default:
          return 'AI features are not included in your subscription.';
      }
    case Sections.WEBHOOKS:
      switch (error.action) {
        default:
          return 'You have reached the maximum number of webhooks for your subscription. Please upgrade your subscription to add more webhooks.';
      }
    case Sections.VIDEOS_PER_MONTH:
      switch (error.action) {
        default:
          return 'You have reached the maximum number of generated videos for your subscription. Please upgrade your subscription to generate more videos.';
      }
    case Sections.ADMIN:
      switch (error.action) {
        default:
          return 'Only an admin of this organization can do this.';
      }
    case Sections.CLIPPING_MINUTES:
      switch (error.action) {
        default:
          return 'You have used all the clipping minutes of your subscription for this month. Please upgrade your subscription to clip more videos.';
      }
  }
};

export class SubscriptionException extends HttpException {
  constructor(message: { section: Sections; action: AuthorizationActions }) {
    // the message is also what an agent gets when a tool is refused
    super(
      { ...message, message: getErrorMessage(message) },
      HttpStatus.PAYMENT_REQUIRED
    );
  }
}
