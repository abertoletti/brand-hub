import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { HttpException, Injectable } from '@nestjs/common';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';

@Injectable()
export class DeletePostTool implements AgentToolInterface {
  constructor(private _postsService: PostsService) {}
  name = 'deletePostTool';
  optionalOnSelfHosted = true;

  run() {
    return createTool({
      id: 'deletePostTool',
      mcp: {
        annotations: {
          title: 'Delete Post',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      description: `
Use this when the user wants to delete a post that was not published yet (scheduled, draft or errored).
Find the post first (list your posts), show it to the user, and pass its "id" and "updatedAt" here with confirm true after the user approved this exact deletion.
It moves the post on that one channel to the trash together with its comments - a post created for several channels has a separate id on each channel. The post is not published.
A repeating post is listed once per repetition with the same id. If it was already published, its history stays and only the future repetitions stop (the result has stopped true).
Any other published post is history and is never deleted, and a post that is being published right now is refused.
To keep the post but take it off the schedule, change its status to draft instead of deleting it.
If the post cannot be deleted, the result contains output.errors explaining why. If it changed in the meantime, list the posts again and ask again.
`,
      inputSchema: z.object({
        id: z.string().describe('The "id" of the post to delete'),
        updatedAt: z
          .string()
          .datetime()
          .describe('The "updatedAt" of the post, exactly as it was listed'),
        confirm: z
          .literal(true)
          .describe('Only after the user approved deleting this exact post'),
      }),
      outputSchema: z.object({
        output: z
          .object({
            postId: z.string(),
            stopped: z
              .boolean()
              .optional()
              .describe('The post stays published and no longer repeats'),
          })
          .or(z.object({ errors: z.string() })),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;

        const [post] = await this._postsService.getPostsRecursively(
          inputData.id,
          false,
          organizationId,
          true
        );

        if (!post) {
          return { output: { errors: 'Post not found' } };
        }

        // deleting goes by group, which a comment shares with its whole thread
        if (post.parentPostId) {
          return {
            output: {
              errors:
                'This id belongs to a comment, pass the id of the main post',
            },
          };
        }

        try {
          const { id, stopped } = (await this._postsService.deletePost(
            organizationId,
            post.group,
            new Date(inputData.updatedAt),
            'agent'
          )) as { id: string; stopped?: boolean };

          return { output: { postId: id, ...(stopped ? { stopped } : {}) } };
        } catch (err) {
          if (err instanceof HttpException) {
            return { output: { errors: err.message } };
          }
          throw err;
        }
      },
    });
  }
}
