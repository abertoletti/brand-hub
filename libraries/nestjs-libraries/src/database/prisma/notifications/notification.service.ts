import { Injectable } from '@nestjs/common';
import { NotificationsRepository } from '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { TemporalService } from 'nestjs-temporal-core';
import { TypedSearchAttributes } from '@temporalio/common';
import { organizationId } from '@gitroom/nestjs-libraries/temporal/temporal.search.attribute';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { noticeText } from '@gitroom/nestjs-libraries/integrations/provider.texts';
import { escape } from 'lodash';

export type NotificationType = 'success' | 'fail' | 'info';

@Injectable()
export class NotificationService {
  constructor(
    private _notificationRepository: NotificationsRepository,
    private _emailService: EmailService,
    private _organizationRepository: OrganizationRepository,
    private _temporalService: TemporalService,
    private _integrationManager: IntegrationManager
  ) {}

  // The workflows write the notices in English and they are saved like that,
  // the person reads them in the language of the installation
  private noticeText(text: string) {
    return noticeText(
      text,
      (identifier) =>
        this._integrationManager
          .getSocialIntegration(identifier.toLowerCase())
          ?.name.split(/\n| Page$/)[0] || identifier
    );
  }

  getMainPageCount(organizationId: string, userId: string) {
    return this._notificationRepository.getMainPageCount(
      organizationId,
      userId
    );
  }

  getNotificationsPaginated(organizationId: string, page: number) {
    return this._notificationRepository.getNotificationsPaginated(
      organizationId,
      page
    );
  }

  async getNotifications(organizationId: string, userId: string) {
    const { notifications, ...list } =
      await this._notificationRepository.getNotifications(
        organizationId,
        userId
      );

    return {
      ...list,
      notifications: notifications.map((notification) => ({
        ...notification,
        content: this.noticeText(notification.content),
      })),
    };
  }

  async inAppNotification(
    orgId: string,
    subject: string,
    message: string,
    sendEmail = false,
    digest = false,
    type: NotificationType = 'success'
  ) {
    await this._notificationRepository.createNotification(orgId, message);
    if (!sendEmail) {
      return;
    }

    const title = this.noticeText(subject);
    const html = escape(this.noticeText(message));

    if (digest) {
      try {
        await this._temporalService.client
          .getRawClient()
          ?.workflow.signalWithStart('digestEmailWorkflowV102', {
            workflowId: 'digest_email_workflow_v1.0.2_' + orgId,
            signal: 'email',
            signalArgs: [
              [
                {
                  title,
                  summary: this.noticeText(
                    '[Brand Folio] Your latest notifications'
                  ),
                  message: html,
                  type,
                },
              ],
            ],
            taskQueue: 'main',
            workflowIdConflictPolicy: 'USE_EXISTING',
            args: [{ organizationId: orgId }],
            typedSearchAttributes: new TypedSearchAttributes([
              {
                key: organizationId,
                value: orgId,
              },
            ]),
          });
      } catch (err) {}

      return;
    }

    await this.sendEmailsToOrg(orgId, title, html, type);
  }

  async sendEmailsToOrg(
    orgId: string,
    subject: string,
    message: string,
    type?: NotificationType
  ) {
    const userOrg = await this._organizationRepository.getAllUsersOrgs(orgId);
    for (const user of userOrg?.users || []) {
      // 'info' type is always sent regardless of preferences
      if (type !== 'info') {
        // Filter users based on their email preferences
        if (type === 'success' && !user.user.sendSuccessEmails) {
          continue;
        }
        if (type === 'fail' && !user.user.sendFailureEmails) {
          continue;
        }
      }
      await this.sendEmail(user.user.email, subject, message);
    }
  }

  async sendEmail(to: string, subject: string, html: string, replyTo?: string) {
    await this._emailService.sendEmail(to, subject, html, 'top', replyTo);
  }

  hasEmailProvider() {
    return this._emailService.hasProvider();
  }
}
