import nodemailer from 'nodemailer';
import striptags from 'striptags';
import { unescape } from 'lodash';
import { EmailInterface } from '@gitroom/nestjs-libraries/emails/email.interface';

const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST,
  port: +process.env.EMAIL_PORT!,
  secure: process.env.EMAIL_SECURE === 'true',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

export class NodeMailerProvider implements EmailInterface {
  name = 'nodemailer';
  validateEnvKeys = [
    'EMAIL_HOST',
    'EMAIL_PORT',
    'EMAIL_SECURE',
    'EMAIL_USER',
    'EMAIL_PASS',
  ];
  async sendEmail(
    to: string,
    subject: string,
    html: string,
    emailFromName: string,
    emailFromAddress: string,
    replyTo?: string,
    headers?: Record<string, string>
  ) {
    // Spam filters trust an email more when it also has a plain text version,
    // the links are written out because there is nothing to click
    const text = unescape(
      striptags(
        html
          .replace(/<a [^<>]*?href="([^"<>]*)"[^<>]*>([^<]*)<\/a>/g, '$2: $1 ')
          .replace(/<br ?\/?>|<\/(p|div|h1|h2)>/g, '\n')
      )
    )
      .replace(/\s*\n\s*/g, '\n')
      .trim();

    const sends = await transporter.sendMail({
      from: `${emailFromName} <${emailFromAddress}>`, // sender address
      to: to, // list of receivers
      subject: subject, // Subject line
      text, // plain text body
      html: html, // html body
      ...(replyTo && { replyTo }),
      ...(headers && { headers }),
    });

    return sends;
  }
}
