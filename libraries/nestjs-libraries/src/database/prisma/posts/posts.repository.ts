import {
  PrismaRepository,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { brandHub } from '@gitroom/nestjs-libraries/services/brand.hub';
import { Post as PostBody } from '@gitroom/nestjs-libraries/dtos/posts/create.post.dto';
import {
  APPROVED_SUBMIT_FOR_ORDER,
  CreationMethod,
  Integration,
  Post,
  Prisma,
  State,
} from '@prisma/client';
import { GetPostsDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.dto';
import { GetPostsListDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.list.dto';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import weekOfYear from 'dayjs/plugin/weekOfYear';
import isSameOrAfter from 'dayjs/plugin/isSameOrAfter';
import utc from 'dayjs/plugin/utc';
import { randomUUID } from 'node:crypto';
import { capitalize } from 'lodash';
import { CreateTagDto } from '@gitroom/nestjs-libraries/dtos/posts/create.tag.dto';
import {
  EncryptionService,
  integrationEncryptedFields,
} from '@gitroom/nestjs-libraries/services/encryption.service';

dayjs.extend(isoWeek);
dayjs.extend(weekOfYear);
dayjs.extend(isSameOrAfter);
dayjs.extend(utc);

@Injectable()
export class PostsRepository {
  constructor(
    private _post: PrismaRepository<'post'>,
    private _popularPosts: PrismaRepository<'popularPosts'>,
    private _comments: PrismaRepository<'comments'>,
    private _tags: PrismaRepository<'tags'>,
    private _tagsPosts: PrismaRepository<'tagsPosts'>,
    private _errors: PrismaRepository<'errors'>,
    private _encryptionService: EncryptionService,
    private _transaction: PrismaTransaction
  ) {}

  // A post that was loaded with its whole channel carries the tokens of the
  // channel the way they are stored, so they are decrypted like in the
  // integration repository
  private async decryptIntegration<T extends { integration?: Integration | null }>(
    post: T | null
  ) {
    return post?.integration
      ? {
          ...post,
          integration: await this._encryptionService.decryptFields(
            post.integration,
            integrationEncryptedFields
          ),
        }
      : post;
  }

  searchForMissingThreeHoursPosts() {
    return this._post.model.post.findMany({
      where: {
        integration: {
          refreshNeeded: false,
          inBetweenSteps: false,
          disabled: false,
          deletedAt: null,
        },
        publishDate: {
          gte: dayjs.utc().subtract(2, 'day').toDate(),
          lt: dayjs.utc().toDate(),
        },
        state: 'QUEUE',
        deletedAt: null,
        parentPostId: null,
      },
      select: {
        id: true,
        organizationId: true,
        integration: {
          select: {
            providerIdentifier: true,
          },
        },
        publishDate: true,
      },
    });
  }

  getPostState(id: string) {
    return this._post.model.post.findUnique({
      where: {
        id,
        deletedAt: null,
      },
      select: {
        state: true,
      },
    });
  }

  getOldPosts(orgId: string, date: string) {
    return this._post.model.post.findMany({
      where: {
        integration: {
          refreshNeeded: false,
          inBetweenSteps: false,
          disabled: false,
        },
        organizationId: orgId,
        publishDate: {
          lte: dayjs(date).toDate(),
        },
        deletedAt: null,
        parentPostId: null,
      },
      orderBy: {
        publishDate: 'desc',
      },
      select: {
        id: true,
        content: true,
        publishDate: true,
        releaseURL: true,
        state: true,
        integration: {
          select: {
            id: true,
            name: true,
            providerIdentifier: true,
            picture: true,
            type: true,
          },
        },
      },
    });
  }

  updateImages(id: string, images: string) {
    return this._post.model.post.update({
      where: {
        id,
      },
      data: {
        image: images,
      },
    });
  }

  updateContent(id: string, orgId: string, content: string) {
    return this._post.model.post.update({
      where: {
        id,
        organizationId: orgId,
      },
      data: {
        content,
      },
      select: {
        id: true,
      },
    });
  }

  getReleases(orgId: string, ids: string[]) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        id: {
          in: ids,
        },
        state: 'PUBLISHED',
        releaseId: {
          not: null,
        },
        integration: {
          refreshNeeded: false,
          deletedAt: null,
        },
        deletedAt: null,
      },
      select: {
        id: true,
        releaseId: true,
        integration: {
          select: {
            providerIdentifier: true,
          },
        },
      },
    });
  }

  getPostUrls(orgId: string, ids: string[]) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        id: {
          in: ids,
        },
      },
      select: {
        id: true,
        releaseURL: true,
      },
    });
  }

  // Post.error persists the raw serialized workflow failure; only curated
  // provider messages are surfaced to the calendar and the public API —
  // bad_body failures whose message came from a provider handleErrors
  // mapping or a hand-written provider throw (unmapped API responses carry
  // the 'Unknown Error' placeholder instead). Internal debug strings (e.g.
  // 'Refresh channel needed') and unmapped failures come out as null, except
  // the two unconfirmed-post strings, which get the notification's text.
  private curatedError(
    error?: string | null,
    integration?: { providerIdentifier: string; name: string }
  ): string | null {
    if (!error) {
      return null;
    }
    // the post may be live, but the platform never gave a final status
    if (
      error === 'Could not confirm the post status' ||
      error === 'Could not publish after several attempts'
    ) {
      return `Your post was sent to ${capitalize(
        integration?.providerIdentifier
      )}, but we couldn't confirm it was published. Please check your ${
        integration?.name
      } account before posting again to avoid duplicates.`;
    }
    try {
      const parsed = JSON.parse(error);
      const [type, message] = parsed?.cause?.failure?.message
        ? [parsed?.cause?.type, parsed?.cause?.failure?.message]
        : [
            parsed?.failure?.cause?.applicationFailureInfo?.type,
            parsed?.failure?.cause?.message,
          ];
      return type === 'bad_body' && message && message !== 'Unknown Error'
        ? message
        : null;
    } catch (err) {
      return null;
    }
  }

  async getPosts(orgId: string, query: GetPostsDto) {
    // Use the provided start and end dates directly
    const startDate = dayjs.utc(query.startDate).toDate();
    const endDate = dayjs.utc(query.endDate).toDate();

    const whereBase = {
      AND: [
        {
          OR: [
            {
              organizationId: orgId,
            },
          ],
        },
      ],
      integration: {
        deletedAt: null as any,
        organizationId: orgId,
        ...(query.customer ? { customerId: query.customer } : {}),
      },
      deletedAt: null as Date | null,
      parentPostId: null as string | null,
    };

    const select = {
      id: true,
      content: true,
      publishDate: true,
      updatedAt: true,
      releaseURL: true,
      releaseId: true,
      state: true,
      error: true,
      intervalInDays: true,
      group: true,
      creationMethod: true,
      settings: true,
      tags: {
        where: {
          tag: {
            deletedAt: null as Date | null,
          },
        },
        select: {
          tag: true,
        },
      },
      integration: {
        select: {
          id: true,
          providerIdentifier: true,
          name: true,
          picture: true,
        },
      },
    };

    // The posts of the range and the repeating posts are loaded separately: as
    // one query ("in the range OR repeating") PostgreSQL can't use the
    // [organizationId, publishDate] index and reads every post of the
    // organization from disk, whatever the range is.
    const [inRange, repeating] = await Promise.all([
      this._post.model.post.findMany({
        where: {
          ...whereBase,
          publishDate: {
            gte: startDate,
            lte: endDate,
          },
          intervalInDays: null,
        },
        select,
      }),
      this._post.model.post.findMany({
        where: {
          ...whereBase,
          intervalInDays: {
            not: null,
          },
        },
        select,
      }),
    ]);

    const list = [...inRange, ...repeating];

    // This runs on the request thread, so keep it linear: push into one array
    // (spreading the accumulator on every post was quadratic and blocked the
    // event loop for seconds on large orgs), and expand repeating posts only
    // inside [startDate, endDate] instead of from their first publish date.
    const rangeStart = dayjs.utc(startDate);
    const rangeEnd = dayjs.utc(endDate);
    const result: any[] = [];

    for (const row of list) {
      const post = {
        ...row,
        // the stored error stays on the row after a retry succeeds
        error:
          row.state === 'ERROR'
            ? this.curatedError(row.error, row.integration)
            : null,
      };
      if (!post.intervalInDays || post.intervalInDays < 1) {
        result.push(post);
        continue;
      }

      const firstDate = dayjs.utc(post.publishDate);
      let occurrence = firstDate;
      if (rangeStart.isAfter(firstDate)) {
        const skip = Math.ceil(
          rangeStart.diff(firstDate, 'day', true) / post.intervalInDays
        );
        occurrence = firstDate.add(skip * post.intervalInDays, 'day');
      }

      while (!occurrence.isAfter(rangeEnd)) {
        result.push({
          ...post,
          publishDate: occurrence.toDate(),
          actualDate: post.publishDate,
        });
        occurrence = occurrence.add(post.intervalInDays, 'day');
      }
    }

    return result;
  }

  async getPostsList(orgId: string, query: GetPostsListDto) {
    const page = query.page || 0;
    const limit = query.limit || 20;
    const skip = page * limit;

    const stateFilter = query.state || 'all';
    const stateAndDate =
      stateFilter === 'scheduled'
        ? {
            state: State.QUEUE,
          }
        : stateFilter === 'draft'
        ? { state: State.DRAFT }
        : stateFilter === 'published'
        ? { state: State.PUBLISHED }
        : {
            state: {
              in: [State.QUEUE, State.DRAFT, State.PUBLISHED, State.ERROR],
            },
          };

    const orderDirection: 'asc' | 'desc' =
      stateFilter === 'published' ? 'desc' : 'asc';

    const where = {
      AND: [
        {
          OR: [
            {
              organizationId: orgId,
            },
          ],
        },
      ],
      ...stateAndDate,
      // Published posts were already posted (publishDate in the past), so fetch
      // all of them; everything else stays upcoming. Ordering handles the rest.
      ...(stateFilter === 'published'
        ? {}
        : { publishDate: { gte: dayjs.utc().toDate() } }),
      deletedAt: null as Date | null,
      parentPostId: null as string | null,
      intervalInDays: null as number | null,

      integration: {
        deletedAt: null as any,
        organizationId: orgId,
        ...(query.customer
          ? {
              customerId: query.customer,
            }
          : {}),
        ...(query.integrations
          ? {
              id: { in: query.integrations },
            }
          : {}),
      },
    };

    const [posts, total] = await Promise.all([
      this._post.model.post.findMany({
        where,
        skip,
        take: limit,
        orderBy: {
          publishDate: orderDirection,
        },
        select: {
          id: true,
          content: true,
          publishDate: true,
          releaseURL: true,
          releaseId: true,
          state: true,
          intervalInDays: true,
          group: true,
          creationMethod: true,
          tags: {
            where: {
              tag: {
                deletedAt: null,
              },
            },
            select: {
              tag: true,
            },
          },
          integration: {
            select: {
              id: true,
              providerIdentifier: true,
              name: true,
              picture: true,
            },
          },
        },
      }),
      this._post.model.post.count({ where }),
    ]);

    return {
      posts,
      total,
      page,
      limit,
      hasMore: skip + posts.length < total,
    };
  }

  // Published posts are the history of the channel, and a post whose time just
  // came may already be on its way out: neither is deleted. A repeating post
  // that was published keeps its history and only stops repeating.
  deletePost(
    orgId: string,
    group: string,
    updatedAt?: Date,
    actor = 'workspace'
  ) {
    return this._transaction.model.$transaction(async (tx) => {
      const where = { organizationId: orgId, group };
      const root = await tx.post.findFirst({
        where: { ...where, parentPostId: null, deletedAt: null },
        select: {
          id: true,
          state: true,
          publishDate: true,
          updatedAt: true,
          intervalInDays: true,
        },
      });
      if (!root) {
        // deleting twice is not an error and never changes the first deletion
        const post = await tx.post.findFirst({
          where: { ...where, parentPostId: null },
          select: { id: true },
        });
        return { id: post?.id, deleted: false, stopped: false };
      }

      const changed = new ConflictException(
        'The post was changed in the meantime. Load it again'
      );
      if (updatedAt && +root.updatedAt !== +updatedAt) {
        throw changed;
      }

      const current = {
        id: root.id,
        deletedAt: null as Date | null,
        updatedAt: root.updatedAt,
      };
      const published = await tx.post.count({
        where: {
          ...where,
          deletedAt: null,
          OR: [
            { state: 'PUBLISHED' },
            { releaseId: { not: null } },
            { releaseURL: { not: null } },
          ],
        },
      });
      if (published && !root.intervalInDays) {
        throw new ConflictException(
          'A published post stays in the history and can not be deleted'
        );
      }

      if (published) {
        const { count } = await tx.post.updateMany({
          where: current,
          data: { intervalInDays: null },
        });
        if (!count) {
          throw changed;
        }
        await brandHub()?.record(tx, orgId, actor, 'stop-repeat', [
          { kind: 'post', id: root.id },
        ]);
        return { id: root.id, deleted: false, stopped: true };
      }

      if (this.isPublishing(root)) {
        throw new ConflictException(
          'The post is being published right now and can not be deleted'
        );
      }

      const data = { deletedAt: new Date() };
      const { count } = await tx.post.updateMany({ where: current, data });
      if (!count) {
        throw changed;
      }
      await tx.post.updateMany({ where: { ...where, deletedAt: null }, data });
      await brandHub()?.record(tx, orgId, actor, 'trash', [
        { kind: 'post', id: root.id },
      ]);
      return { id: root.id, deleted: true, stopped: false };
    });
  }

  // The post is gone from the platform, so it is no longer history: it goes to
  // the trash as a draft, and once restored it can be published again
  deleteRelease(
    orgId: string,
    id: string,
    group: string,
    releaseId: string,
    actor = 'workspace'
  ) {
    return this._transaction.model.$transaction(async (tx) => {
      await tx.post.updateMany({
        where: { organizationId: orgId, group, deletedAt: null },
        data: {
          state: 'DRAFT',
          releaseId: null,
          releaseURL: null,
          intervalInDays: null,
          deletedAt: new Date(),
        },
      });
      await brandHub()?.record(tx, orgId, actor, 'delete-release', [
        { kind: 'post', id, details: { releaseId } },
      ]);
    });
  }

  // Later than this the post was missed, and deleting it is what keeps the
  // missing posts sweep from publishing it
  private isPublishing(post: { state: State; publishDate: Date }) {
    const late = Date.now() - +post.publishDate;
    return post.state === 'QUEUE' && late >= 0 && late < 60 * 60 * 1000;
  }

  // Take a channel out of use without losing its posts:
  // archive     stops publishing and keeps the credentials, analytics stay readable
  // disconnect  erases the credentials, the same account can be connected again
  // delete      disconnects, and only a channel that was never used leaves the list
  // trash       only leaves the list, and a used channel is refused
  // Posts that would still go out are never dropped silently: they stop the
  // operation, or go back to drafts when the caller asks for it.
  retireChannel(
    orgId: string,
    id: string,
    options: {
      mode: 'archive' | 'disconnect' | 'delete' | 'trash';
      queued?: 'block' | 'draft';
      updatedAt?: Date;
      dryRun?: boolean;
      actor?: string;
    }
  ) {
    const { mode, queued, updatedAt, dryRun, actor = 'workspace' } = options;
    return this._transaction.model.$transaction(
      async (tx) => {
        const hub = brandHub();
        const usage = (await hub?.channelUsage(tx, orgId, id)) || [];
        const channel = await tx.integration.findFirst({
          where: { id, organizationId: orgId },
          select: {
            id: true,
            createdAt: true,
            updatedAt: true,
            deletedAt: true,
          },
        });
        // the credentials of a channel deleted in the past can still be erased
        if (!channel || (channel.deletedAt && mode !== 'disconnect')) {
          throw new NotFoundException('Channel not found');
        }
        if (
          updatedAt &&
          +(channel.updatedAt || channel.createdAt) !== +updatedAt
        ) {
          throw new ConflictException(
            'The channel was changed in the meantime. Load it again'
          );
        }

        const where = {
          organizationId: orgId,
          integrationId: id,
          deletedAt: null as Date | null,
        };
        const waiting = await tx.post.findMany({
          where: {
            ...where,
            parentPostId: null,
            OR: [
              { state: 'QUEUE' },
              { state: 'PUBLISHED', intervalInDays: { gt: 0 } },
            ],
          },
          select: { id: true, state: true, publishDate: true },
        });
        const posts = await tx.post.count({
          where: { organizationId: orgId, integrationId: id },
        });
        const publishing = waiting.filter((p) => this.isPublishing(p)).length;
        const repeating = waiting.filter((p) => p.state === 'PUBLISHED').length;
        const used = !!posts || !!usage.length;
        const result = {
          id,
          mode:
            mode !== 'delete'
              ? mode
              : used
              ? ('disconnect' as const)
              : ('trash' as const),
          used,
          posts,
          scheduled: waiting.length - repeating,
          repeating,
          publishing,
          usage,
        };
        if (dryRun) {
          return { ...result, dryRun, stopped: [] as string[] };
        }
        if (used && mode === 'trash') {
          throw new ConflictException({
            message: 'This channel is in use. Archive or disconnect it instead',
            ...result,
          });
        }
        if (publishing) {
          throw new ConflictException({
            message: 'A post of this channel is being published right now',
            ...result,
          });
        }
        if (waiting.length && queued !== 'draft') {
          throw new ConflictException({
            message:
              'This channel still has scheduled posts. Move them to drafts explicitly to continue',
            ...result,
          });
        }

        if (waiting.length) {
          await tx.post.updateMany({
            where: { ...where, state: 'QUEUE' },
            data: { state: 'DRAFT' },
          });
          await tx.post.updateMany({
            where: { ...where, state: 'PUBLISHED', intervalInDays: { gt: 0 } },
            data: { intervalInDays: null },
          });
        }
        await tx.integration.update({
          where: { id },
          select: { id: true },
          data:
            mode === 'archive'
              ? { disabled: true }
              : {
                  token: '',
                  refreshToken: '',
                  customInstanceDetails: null,
                  refreshNeeded: true,
                  ...(result.mode === 'trash'
                    ? { deletedAt: new Date() }
                    : {}),
                },
        });
        await hub?.record(
          tx,
          orgId,
          actor,
          result.mode,
          [
            {
              kind: 'channel',
              id,
              details: { drafts: result.scheduled, repeating },
            },
          ]
        );
        return { ...result, stopped: waiting.map((p) => p.id) };
      },
      { timeout: 15000 }
    );
  }

  async getPostsByGroup(orgId: string, group: string) {
    const posts = await this._post.model.post.findMany({
      where: {
        group,
        ...(orgId ? { organizationId: orgId } : {}),
        deletedAt: null,
      },
      include: {
        integration: true,
        tags: {
          where: {
            tag: {
              deletedAt: null,
            },
          },
          select: {
            tag: true,
          },
        },
      },
    });

    return Promise.all(posts.map((p) => this.decryptIntegration(p)));
  }

  // the posts of the other channels in the batch, without the given group
  getPostsByBatch(orgId: string, batchId: string, exceptGroup: string) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        batchId,
        group: {
          not: exceptGroup,
        },
        deletedAt: null,
        integration: {
          deletedAt: null,
        },
      },
      orderBy: {
        createdAt: 'asc',
      },
    });
  }

  async getPost(
    id: string,
    includeIntegration = false,
    orgId?: string,
    isFirst?: boolean
  ) {
    const post = await this._post.model.post.findUnique({
      where: {
        id,
        ...(orgId ? { organizationId: orgId } : {}),
        deletedAt: null,
      },
      include: {
        ...(includeIntegration
          ? {
              integration: true,
              tags: {
                where: {
                  tag: {
                    deletedAt: null,
                  },
                },
                select: {
                  tag: true,
                },
              },
            }
          : {}),
        childrenPost: true,
      },
    });

    return this.decryptIntegration(post);
  }

  updatePost(id: string, postId: string, releaseURL: string) {
    return this._post.model.post.update({
      where: {
        id,
      },
      data: {
        state: 'PUBLISHED',
        releaseURL,
        releaseId: postId,
      },
      select: {
        id: true,
        organizationId: true,
        parentPostId: true,
        content: true,
        integration: {
          select: {
            providerIdentifier: true,
          },
        },
      },
    });
  }

  updateReleaseId(
    id: string,
    orgId: string,
    releaseId: string,
    releaseURL?: string
  ) {
    return this._post.model.post.update({
      where: {
        id,
        organizationId: orgId,
        releaseId: 'missing',
      },
      data: {
        releaseId: String(releaseId),
        ...(releaseURL ? { releaseURL } : {}),
      },
    });
  }

  updateResolvedRelease(
    id: string,
    orgId: string,
    releaseId: string,
    releaseURL: string
  ) {
    return this._post.model.post.update({
      where: {
        id,
        organizationId: orgId,
      },
      data: {
        releaseId,
        releaseURL,
      },
    });
  }

  async changeState(id: string, state: State, err?: any, body?: any) {
    const update = await this._post.model.post.update({
      where: {
        id,
      },
      data: {
        state,
        ...(err
          ? { error: typeof err === 'string' ? err : JSON.stringify(err) }
          : {}),
      },
      include: {
        integration: {
          select: {
            providerIdentifier: true,
          },
        },
      },
    });

    if (state === 'ERROR' && err && body) {
      try {
        await this._errors.model.errors.create({
          data: {
            message: typeof err === 'string' ? err : JSON.stringify(err),
            organizationId: update.organizationId,
            platform: update.integration.providerIdentifier,
            postId: update.id,
            body: typeof body === 'string' ? body : JSON.stringify(body),
          },
        });
      } catch (err) {}
    }

    return update;
  }

  getErrorsByPostIds(postIds: string[]) {
    return this._errors.model.errors.findMany({
      where: {
        postId: { in: postIds },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async changeDate(
    orgId: string,
    id: string,
    date: string,
    isDraft: boolean,
    action: 'schedule' | 'update' = 'schedule'
  ) {
    return this._post.model.post.update({
      where: {
        organizationId: orgId,
        id,
      },
      data: {
        publishDate: dayjs(date).toDate(),
        // schedule: set state to QUEUE (or DRAFT if it was a draft)
        // update: don't change the state
        ...(action === 'schedule'
          ? {
              state: isDraft ? 'DRAFT' : 'QUEUE',
              releaseId: null,
              releaseURL: null,
            }
          : {}),
      },
    });
  }

  // The posts of a month still to be published, a thread counts as one. With
  // `except` the posts that are being saved again are left out.
  countQueuedPosts(orgId: string, from: Date, to: Date, except: string[] = []) {
    return this._post.model.post.count({
      where: {
        organizationId: orgId,
        parentPostId: null,
        id: {
          notIn: except,
        },
        deletedAt: null,
        state: 'QUEUE',
        publishDate: {
          gte: from,
          lt: to,
        },
      },
    });
  }

  // What is still to be published on some platforms, comments included
  getQueuedMessages(orgId: string, providers: string[]) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        state: 'QUEUE',
        integration: {
          providerIdentifier: {
            in: providers,
          },
        },
      },
      select: {
        id: true,
        group: true,
        parentPostId: true,
        publishDate: true,
        content: true,
        integrationId: true,
        integration: {
          select: {
            providerIdentifier: true,
          },
        },
      },
    });
  }

  countPostsOfOtherOrganizations(orgId: string, ids: string[]) {
    return this._post.model.post.count({
      where: {
        organizationId: {
          not: orgId,
        },
        id: {
          in: ids,
        },
      },
    });
  }

  // The files of a post can't be deleted while the post is saved, and a file
  // that is already in the trash can't get a new use.
  private async holdMedia(
    tx: Prisma.TransactionClient,
    orgId: string,
    value: PostBody['value']
  ) {
    const paths = [
      ...new Set(
        value.flatMap((p) => (p.image || []).map((image) => image.path))
      ),
    ].filter(Boolean);
    if (!paths.length) {
      return;
    }

    const where = { organizationId: orgId, path: { in: paths } };
    await tx.media.updateMany({
      where: { ...where, deletedAt: null },
      data: { updatedAt: new Date() },
    });
    const files = await tx.media.findMany({
      where,
      select: { path: true, deletedAt: true },
    });
    const trashed = paths.filter(
      (path) =>
        files.some((f) => f.path === path) &&
        !files.some((f) => f.path === path && !f.deletedAt)
    );
    if (!trashed.length) {
      return;
    }

    // a post saved before its file was deleted can still be edited
    const saved = await tx.post.findMany({
      where: {
        organizationId: orgId,
        id: { in: value.map((p) => p.id).filter(Boolean) },
      },
      select: { image: true },
    });
    if (
      trashed.some((path) => !saved.some((post) => post.image?.includes(path)))
    ) {
      throw new ConflictException(
        'A file of this post is in the trash. Restore it or choose another one'
      );
    }
  }

  createOrUpdatePost(
    state: 'draft' | 'schedule' | 'now' | 'update',
    orgId: string,
    date: string,
    body: PostBody,
    tags: { value: string; label: string }[],
    creationMethod: CreationMethod,
    inter?: number,
    // Keep the existing group instead of rotating it, so open clients
    // (calendar) holding the group stay valid. Used by out-of-band updates
    // (agent / MCP / public API); the dashboard keeps the rotate-and-sweep.
    keepGroup = false,
    // Shared by the posts saved together for several channels, so opening one
    // of them in the editor brings the others.
    batchId?: string
  ) {
    return this._transaction.model.$transaction(
      async (tx) => {
        await this.holdMedia(tx, orgId, body.value);
        const posts: Post[] = [];
        const uuid = randomUUID();
        const group = keepGroup && body.group ? body.group : uuid;

        // an edited post stays in the batch it was created in, even when it is
        // saved on its own or with a group that was rotated since
        const ids = body.value.map((value) => value.id).filter(Boolean);
        const existingBatchId =
          body.group || ids.length
            ? (
                await tx.post.findFirst({
                  where: {
                    organizationId: orgId,
                    deletedAt: null,
                    batchId: {
                      not: null,
                    },
                    OR: [
                      ...(body.group ? [{ group: body.group }] : []),
                      ...(ids.length ? [{ id: { in: ids } }] : []),
                    ],
                  },
                  select: {
                    batchId: true,
                  },
                })
              )?.batchId
            : undefined;

        for (const value of body.value) {
          const updateData = (type: 'create' | 'update') => ({
            publishDate: dayjs(date).toDate(),
            integration: {
              connect: {
                id: body.integration.id,
                organizationId: orgId,
              },
            },
            ...(posts?.[posts.length - 1]?.id
              ? {
                  parentPost: {
                    connect: {
                      id: posts[posts.length - 1]?.id,
                    },
                  },
                }
              : type === 'update'
              ? {
                  parentPost: {
                    disconnect: true,
                  },
                }
              : {}),
            content: value.content,
            delay: value.delay || 0,
            group,
            batchId: existingBatchId || batchId,
            intervalInDays: inter ? +inter : null,
            approvedSubmitForOrder: APPROVED_SUBMIT_FOR_ORDER.NO,
            ...(type === 'create' ? { creationMethod } : {}),
            ...(state === 'update'
              ? {}
              : {
                  state:
                    state === 'draft' ? ('DRAFT' as const) : ('QUEUE' as const),
                }),
            image: JSON.stringify(value.image),
            settings: JSON.stringify(body.settings),
            organization: {
              connect: {
                id: orgId,
              },
            },
          });

          posts.push(
            await tx.post.upsert({
              where: {
                id: value.id || randomUUID(),
              },
              create: { ...updateData('create') },
              update: {
                ...updateData('update'),
                lastMessage: {
                  disconnect: true,
                },
                submittedForOrder: {
                  disconnect: true,
                },
              },
            })
          );

          if (posts.length === 1) {
            await tx.tagsPosts.deleteMany({
              where: {
                post: {
                  id: posts[0].id,
                },
              },
            });

            if (tags.length) {
              const tagsList = await tx.tags.findMany({
                where: {
                  orgId: orgId,
                  deletedAt: null,
                  name: {
                    in: tags.map((tag) => tag.label).filter((f) => f),
                  },
                },
              });

              if (tagsList.length) {
                await tx.post.update({
                  where: {
                    id: posts[posts.length - 1].id,
                  },
                  data: {
                    tags: {
                      createMany: {
                        data: tagsList.map((tag) => ({
                          tagId: tag.id,
                        })),
                      },
                    },
                  },
                });
              }
            }
          }
        }

        const previousPost = body.group
          ? (
              await tx.post.findFirst({
                where: {
                  organizationId: orgId,
                  group: body.group,
                  deletedAt: null,
                  parentPostId: null,
                },
                select: {
                  id: true,
                },
              })
            )?.id!
          : undefined;

        if (body.group && !keepGroup) {
          await tx.post.updateMany({
            where: {
              organizationId: orgId,
              group: body.group,
              deletedAt: null,
            },
            data: {
              parentPostId: null,
              deletedAt: new Date(),
            },
          });
        }

        // keepGroup: the updated rows still carry the old group, so sweep only the
        // rows dropped from it (removed comments) by id instead of by group.
        if (body.group && keepGroup) {
          await tx.post.updateMany({
            where: {
              organizationId: orgId,
              group: body.group,
              deletedAt: null,
              id: {
                notIn: posts.map((p) => p.id),
              },
            },
            data: {
              parentPostId: null,
              deletedAt: new Date(),
            },
          });
        }

        const channel = await tx.integration.findFirst({
          where: { id: body.integration.id, organizationId: orgId },
          select: { deletedAt: true },
        });
        if (channel?.deletedAt) {
          throw new ConflictException('This channel was deleted');
        }

        return { previousPost, posts };
      },
      { timeout: 30000 }
    );
  }

  async submit(id: string, order: string, buyerOrganizationId: string) {
    return this._post.model.post.update({
      where: {
        id,
      },
      data: {
        submittedForOrderId: order,
        approvedSubmitForOrder: 'WAITING_CONFIRMATION',
        submittedForOrganizationId: buyerOrganizationId,
      },
      select: {
        id: true,
        description: true,
        submittedForOrder: {
          select: {
            messageGroupId: true,
          },
        },
      },
    });
  }

  updateMessage(id: string, messageId: string) {
    return this._post.model.post.update({
      where: {
        id,
      },
      data: {
        lastMessageId: messageId,
      },
    });
  }

  async getPostById(id: string, org?: string) {
    const post = await this._post.model.post.findUnique({
      where: {
        id,
        ...(org ? { organizationId: org } : {}),
      },
      include: {
        integration: true,
        submittedForOrder: {
          include: {
            posts: {
              where: {
                state: 'PUBLISHED',
              },
            },
            ordersItems: true,
            seller: {
              select: {
                id: true,
                account: true,
              },
            },
          },
        },
      },
    });

    return this.decryptIntegration(post);
  }

  private get postTimelineSelect() {
    return {
      id: true,
      state: true,
      publishDate: true,
      createdAt: true,
      updatedAt: true,
      deletedAt: true,
      releaseId: true,
      releaseURL: true,
      error: true,
      creationMethod: true,
      group: true,
      parentPostId: true,
    } as const;
  }

  getPostTimeline(id: string, org: string) {
    return this._post.model.post.findFirst({
      where: {
        id,
        organizationId: org,
      },
      select: {
        ...this.postTimelineSelect,
        integration: {
          select: {
            id: true,
            name: true,
            providerIdentifier: true,
            disabled: true,
            refreshNeeded: true,
            deletedAt: true,
          },
        },
        childrenPost: {
          select: this.postTimelineSelect,
          orderBy: { publishDate: 'asc' as const },
        },
        errors: {
          select: {
            id: true,
            platform: true,
            message: true,
            body: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' as const },
        },
      },
    });
  }

  findAllExistingCategories() {
    return this._popularPosts.model.popularPosts.findMany({
      select: {
        category: true,
      },
      distinct: ['category'],
    });
  }

  findAllExistingTopicsOfCategory(category: string) {
    return this._popularPosts.model.popularPosts.findMany({
      where: {
        category,
      },
      select: {
        topic: true,
      },
      distinct: ['topic'],
    });
  }

  findPopularPosts(category: string, topic?: string) {
    return this._popularPosts.model.popularPosts.findMany({
      where: {
        category,
        ...(topic ? { topic } : {}),
      },
      select: {
        content: true,
        hook: true,
      },
    });
  }

  createPopularPosts(post: {
    category: string;
    topic: string;
    content: string;
    hook: string;
  }) {
    return this._popularPosts.model.popularPosts.create({
      data: {
        category: 'category',
        topic: 'topic',
        content: 'content',
        hook: 'hook',
      },
    });
  }

  async getPostsCountsByDates(
    orgId: string,
    times: number[],
    date: dayjs.Dayjs
  ) {
    const dates = await this._post.model.post.findMany({
      where: {
        deletedAt: null,
        organizationId: orgId,
        publishDate: {
          in: times.map((time) => {
            return date.clone().add(time, 'minutes').toDate();
          }),
        },
      },
    });

    return times.filter(
      (time) =>
        date.clone().add(time, 'minutes').isAfter(dayjs.utc()) &&
        !dates.find((dateFind) => {
          return (
            dayjs
              .utc(dateFind.publishDate)
              .diff(date.clone().startOf('day'), 'minutes') == time
          );
        })
    );
  }

  getCommentsForPosts(postIds: string[]) {
    return this._comments.model.comments.findMany({
      where: {
        postId: {
          in: postIds,
        },
        deletedAt: null,
      },
      include: {
        user: {
          select: {
            name: true,
            lastName: true,
          },
        },
      },
      orderBy: {
        createdAt: 'asc',
      },
    });
  }

  getCommentById(id: string) {
    return this._comments.model.comments.findFirst({
      where: {
        id,
        deletedAt: null,
      },
      include: {
        post: {
          select: {
            id: true,
            organizationId: true,
          },
        },
      },
    });
  }

  setCommentResolved(id: string, resolvedAt: Date | null) {
    return this._comments.model.comments.update({
      where: {
        id,
      },
      data: {
        resolvedAt,
      },
    });
  }

  getAnchoredCommentsForPost(postId: string) {
    return this._comments.model.comments.findMany({
      where: {
        postId,
        deletedAt: null,
        anchorStart: {
          not: null,
        },
      },
    });
  }

  detachAnchorsForPost(postId: string, ids: string[]) {
    return this._comments.model.comments.updateMany({
      where: {
        postId,
        id: {
          in: ids,
        },
      },
      data: {
        anchorStart: null,
        anchorEnd: null,
      },
    });
  }

  async getTags(orgId: string) {
    return this._tags.model.tags.findMany({
      where: {
        orgId,
        deletedAt: null,
      },
    });
  }

  createTag(orgId: string, body: CreateTagDto) {
    return this._tags.model.tags.create({
      data: {
        orgId,
        name: body.name,
        color: body.color,
      },
    });
  }

  editTag(id: string, orgId: string, body: CreateTagDto) {
    return this._tags.model.tags.update({
      where: {
        id,
      },
      data: {
        name: body.name,
        color: body.color,
      },
    });
  }

  async deleteTag(id: string, orgId: string) {
    const tag = await this._tags.model.tags.update({
      where: {
        id,
        orgId,
      },
      data: {
        deletedAt: new Date(),
      },
    });

    await this._tagsPosts.model.tagsPosts.deleteMany({
      where: {
        tagId: tag.id,
      },
    });

    return tag;
  }

  createComment(
    orgId: string,
    userId: string | null,
    postId: string,
    content: string,
    extra: {
      displayName?: string;
      parentId?: string;
      anchorStart?: number;
      anchorEnd?: number;
      anchorQuote?: string;
    } = {}
  ) {
    return this._comments.model.comments.create({
      data: {
        organizationId: orgId,
        userId,
        postId,
        content,
        displayName: extra.displayName ?? null,
        parentId: extra.parentId ?? null,
        anchorStart: extra.anchorStart ?? null,
        anchorEnd: extra.anchorEnd ?? null,
        anchorQuote: extra.anchorQuote ?? null,
      },
    });
  }

  async getPostByForWebhookId(postId: string, integrationId: string) {
    const select = {
      id: true,
      content: true,
      publishDate: true,
      releaseURL: true,
      state: true,
      integration: {
        select: {
          id: true,
          name: true,
          providerIdentifier: true,
          picture: true,
          type: true,
        },
      },
    };

    const posts = await this._post.model.post.findMany({
      where: {
        id: postId,
        deletedAt: null,
        parentPostId: null,
      },
      select,
    });

    if (posts.length) {
      return posts;
    }

    // The running workflows pass the platform's post id, which updatePost
    // already stored on the row as releaseId before the webhook is sent.
    return this._post.model.post.findMany({
      where: {
        releaseId: postId,
        integrationId,
        deletedAt: null,
        parentPostId: null,
      },
      orderBy: {
        updatedAt: 'desc' as const,
      },
      take: 1,
      select,
    });
  }

  async getPostsSince(orgId: string, since: string) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        publishDate: {
          gte: new Date(since),
        },
        deletedAt: null,
        parentPostId: null,
      },
      select: {
        id: true,
        content: true,
        publishDate: true,
        releaseURL: true,
        state: true,
        integration: {
          select: {
            id: true,
            name: true,
            providerIdentifier: true,
            picture: true,
            type: true,
          },
        },
      },
    });
  }
}
