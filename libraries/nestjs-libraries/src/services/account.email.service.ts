import { Injectable } from '@nestjs/common';
import { escape } from 'lodash';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';

const texts = {
  it: {
    activation: (url: string) => ({
      subject: 'Attiva il tuo account',
      html: `<p>Manca un solo passo per usare Brand Folio: <a href="${url}">attiva il tuo account</a>.</p><p>Se non hai creato tu questo account, ignora questa email.</p>`,
    }),
    resetPassword: (url: string) => ({
      subject: 'Scegli una nuova password',
      html: `<p>Ci hai chiesto di cambiare la password: <a href="${url}">scegline una nuova</a>. Il link vale 20 minuti.</p><p>Se non l’hai chiesto tu, ignora questa email: la password resta quella di prima.</p>`,
    }),
    invitation: (
      name: string,
      inviter: string,
      organization: string,
      url: string
    ) => ({
      subject: `${name} ti invita in "${organization}"`,
      html: `<p>${escape(inviter)} ti invita a lavorare in "${escape(
        organization
      )}" su Brand Folio.</p><p><a href="${url}">Accetta l’invito</a>: il link vale 2 giorni.</p>`,
    }),
    loginChanged: (email: string) => ({
      subject: 'Il tuo accesso a Brand Folio è cambiato',
      html: `<p>Un amministratore ha cambiato l’accesso al tuo account. Da ora entri con ${escape(
        email
      )}.</p><p>L’abbonamento e il piano sono rimasti gli stessi. Se volevi disdire l’abbonamento, fallo dalla pagina dei pagamenti.</p>`,
    }),
  },
  en: {
    activation: (url: string) => ({
      subject: 'Activate your account',
      html: `<p>One last step to use Brand Folio: <a href="${url}">activate your account</a>.</p><p>If you did not create this account, ignore this email.</p>`,
    }),
    resetPassword: (url: string) => ({
      subject: 'Choose a new password',
      html: `<p>You asked to change your password: <a href="${url}">choose a new one</a>. The link works for 20 minutes.</p><p>If it was not you, ignore this email: your password stays the same.</p>`,
    }),
    invitation: (
      name: string,
      inviter: string,
      organization: string,
      url: string
    ) => ({
      subject: `${name} invited you to join "${organization}"`,
      html: `<p>${escape(inviter)} invited you to work in "${escape(
        organization
      )}" on Brand Folio.</p><p><a href="${url}">Accept the invitation</a>: the link works for 2 days.</p>`,
    }),
    loginChanged: (email: string) => ({
      subject: 'Your Brand Folio login was changed',
      html: `<p>An administrator changed the login of your account. You now sign in with ${escape(
        email
      )}.</p><p>Your subscription and plan stay the same. If you wanted to cancel a subscription, do it from the billing page.</p>`,
    }),
  },
};

// The emails about signing in and joining a workspace, in the language of the
// page that asked for them
@Injectable()
export class AccountEmailService {
  constructor(private _emailService: EmailService) {}

  // without a language, as when an administrator acts, the one of the installation
  private texts(language = process.env.BRAND_HUB_MODULE ? 'it' : 'en') {
    return language === 'it' ? texts.it : texts.en;
  }

  activation(email: string, language: string | undefined, jwt: string) {
    const { subject, html } = this.texts(language).activation(
      `${process.env.FRONTEND_URL}/auth/activate/${jwt}`
    );
    return this._emailService.sendEmailSync(email, subject, html);
  }

  resetPassword(email: string, language: string | undefined, token: string) {
    const { subject, html } = this.texts(language).resetPassword(
      `${process.env.FRONTEND_URL}/auth/forgot/${token}`
    );
    return this._emailService.sendEmailSync(email, subject, html);
  }

  invitation(
    email: string,
    language: string | undefined,
    inviter: { name?: string | null; email: string },
    organization: string,
    url: string
  ) {
    const { subject, html } = this.texts(language).invitation(
      inviter.name || inviter.email,
      inviter.name ? `${inviter.name} (${inviter.email})` : inviter.email,
      organization,
      url
    );
    return this._emailService.sendEmail(email, subject, html, 'top');
  }

  loginChanged(email: string) {
    const { subject, html } = this.texts().loginChanged(email);
    return this._emailService.sendEmail(email, subject, html, 'top');
  }
}
