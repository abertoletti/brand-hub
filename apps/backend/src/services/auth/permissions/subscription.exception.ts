import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import {
  Sections,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';

@Catch(SubscriptionException)
export class SubscriptionExceptionFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const status = exception.getStatus();
    const { message } = exception;
    const { section } = exception.getResponse() as { section: Sections };
    const role = ctx.getRequest()?.org?.users?.[0]?.role;

    response.status(status).json({
      statusCode: status,
      message,
      section,
      url: process.env.FRONTEND_URL + '/billing',
      ...(role
        ? { canManageBillingUi: role === 'SUPERADMIN' || role === 'ADMIN' }
        : {}),
    });
  }
}
