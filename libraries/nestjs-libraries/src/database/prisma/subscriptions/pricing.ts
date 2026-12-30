export interface PricingInnerInterface {
  current: string;
  name: string;
  month_price: number;
  year_price: number;
  brands: number;
  channel?: number;
  // false: only the channels of the providers with `freePlan`
  all_channels: boolean;
  posts_per_month: number;
  // the posts a month on the providers with `linkPosts`
  metered_posts: number;
  team_members: boolean;
  members: number;
  community_features: boolean;
  featured_by_gitroom: boolean;
  ai: boolean;
  import_from_channels: boolean;
  image_generator?: boolean;
  image_generation_count: number;
  generate_videos: number;
  clipping_minutes: number;
  public_api: boolean;
  webhooks: number;
  autoPost: boolean;
}
export interface PricingInterface {
  [key: string]: PricingInnerInterface;
}
// Prices in EUR, VAT included. The keys are stored with every subscription, the
// customer only sees the names. The plans are listed from the smallest.
export const pricing: PricingInterface = {
  FREE: {
    current: 'FREE',
    name: 'Free',
    month_price: 0,
    year_price: 0,
    brands: 1,
    channel: 3,
    all_channels: false,
    posts_per_month: 30,
    metered_posts: 0,
    team_members: false,
    members: 1,
    community_features: false,
    featured_by_gitroom: false,
    ai: false,
    import_from_channels: false,
    image_generator: false,
    image_generation_count: 0,
    generate_videos: 0,
    clipping_minutes: 0,
    public_api: false,
    webhooks: 0,
    autoPost: false,
  },
  STANDARD: {
    current: 'STANDARD',
    name: 'Personal',
    month_price: 9,
    year_price: 90,
    brands: 1,
    channel: 6,
    all_channels: true,
    posts_per_month: 1000000,
    metered_posts: 50,
    team_members: false,
    members: 1,
    community_features: false,
    featured_by_gitroom: false,
    ai: false,
    import_from_channels: true,
    image_generator: false,
    image_generation_count: 0,
    generate_videos: 0,
    clipping_minutes: 0,
    public_api: true,
    webhooks: 2,
    autoPost: false,
  },
  PRO: {
    current: 'PRO',
    name: 'Personal Plus',
    month_price: 19,
    year_price: 190,
    brands: 10,
    channel: 40,
    all_channels: true,
    posts_per_month: 1000000,
    metered_posts: 150,
    team_members: false,
    members: 1,
    community_features: true,
    featured_by_gitroom: true,
    ai: false,
    import_from_channels: true,
    image_generator: false,
    image_generation_count: 0,
    generate_videos: 0,
    clipping_minutes: 0,
    public_api: true,
    webhooks: 10,
    autoPost: true,
  },
  TEAM: {
    current: 'TEAM',
    name: 'Team',
    month_price: 29,
    year_price: 290,
    brands: 15,
    channel: 60,
    all_channels: true,
    posts_per_month: 1000000,
    metered_posts: 250,
    team_members: true,
    members: 5,
    community_features: true,
    featured_by_gitroom: true,
    ai: false,
    import_from_channels: true,
    image_generator: false,
    image_generation_count: 0,
    generate_videos: 0,
    clipping_minutes: 0,
    public_api: true,
    webhooks: 10,
    autoPost: true,
  },
  ULTIMATE: {
    current: 'ULTIMATE',
    name: 'Team Plus',
    month_price: 59,
    year_price: 590,
    brands: 40,
    channel: 160,
    all_channels: true,
    posts_per_month: 1000000,
    metered_posts: 600,
    team_members: true,
    members: 15,
    community_features: true,
    featured_by_gitroom: true,
    ai: false,
    import_from_channels: true,
    image_generator: false,
    image_generation_count: 0,
    generate_videos: 0,
    clipping_minutes: 0,
    public_api: true,
    webhooks: 30,
    autoPost: true,
  },
};

// Bought once, for the providers with `linkPosts`. They stay until they are used.
export const postsPack = {
  posts: 100,
  price: 5,
};

// Every workspace can try one paid plan at a time, once and without a card: that
// is why it has fewer posts on the providers with `linkPosts`.
export const trial = {
  days: 7,
  metered_posts: 15,
};

// An instance without billing has no plans: nothing is limited or hidden
export const unlimited: PricingInnerInterface = {
  current: 'ULTIMATE',
  name: 'Brand Folio',
  month_price: 0,
  year_price: 0,
  brands: 10000,
  channel: 10000,
  all_channels: true,
  posts_per_month: 1000000,
  metered_posts: 1000000,
  team_members: true,
  members: 10000,
  community_features: true,
  featured_by_gitroom: true,
  ai: true,
  import_from_channels: true,
  image_generator: true,
  image_generation_count: 500,
  generate_videos: 60,
  clipping_minutes: 600,
  public_api: true,
  webhooks: 10000,
  autoPost: true,
};
