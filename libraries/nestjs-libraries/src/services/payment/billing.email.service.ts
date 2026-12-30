import { Injectable } from '@nestjs/common';
import dayjs from 'dayjs';
import { escape } from 'lodash';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { BillingWithdrawalDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.withdrawal.dto';
import { PaymentWithdrawal } from '@gitroom/nestjs-libraries/services/payment/payment.provider.interface';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';

dayjs.extend(utc);
dayjs.extend(timezone);

type Plan = {
  name: string;
  price: number;
  period: 'MONTHLY' | 'YEARLY';
  // when it renews or ends
  date: Date;
};

const billingUrl = () => `${process.env.FRONTEND_URL}/billing`;

const terms = (label: string) =>
  process.env.TERMS_URL
    ? `<p><a href="${process.env.TERMS_URL}">${label}</a></p>`
    : '';

const texts = {
  it: {
    day: (date: Date) => dayjs(date).format('DD/MM/YYYY'),
    amount: (value: number) => value.toFixed(2).replace('.', ','),
    price: ({ price, period }: Plan) =>
      `${price.toFixed(2).replace('.', ',')} € ${
        period === 'YEARLY' ? 'all’anno' : 'al mese'
      }, IVA inclusa`,
    withdrawal: (startNow: boolean) =>
      `<p><b>Diritto di recesso.</b> Se hai acquistato come consumatore puoi recedere entro 14 giorni da oggi, senza indicare il motivo, con «Recedere dal contratto qui» nella <a href="${billingUrl()}">pagina dei pagamenti</a>. ${
        startNow
          ? 'Hai chiesto di iniziare subito il servizio: se recedi, ti rimborsiamo la parte che non hai usato.'
          : 'Se recedi, ti rimborsiamo tutto.'
      }</p>${terms('Condizioni di servizio')}`,
    confirmed: (plan: string, price: string, date: string) => ({
      subject: `Il piano ${plan} è attivo`,
      html: `<p>Hai attivato il piano ${plan}: ${price}.</p><p>Si rinnova da solo il ${date}. Puoi disdire quando vuoi dalla <a href="${billingUrl()}">pagina dei pagamenti</a>: tieni il piano fino alla fine del periodo già pagato.</p>`,
    }),
    pack: (posts: number, price: string) => ({
      subject: `Hai acquistato ${posts} post per X`,
      html: `<p>Abbiamo aggiunto ${posts} post per X al tuo spazio di lavoro, per ${price} €, IVA inclusa. Non scadono.</p>`,
    }),
    renewal: (plan: string, price: string, date: string) => ({
      subject: `Il piano ${plan} si rinnova il ${date}`,
      html: `<p>Il ${date} il piano ${plan} si rinnova da solo: ${price}.</p><p>Se non vuoi rinnovarlo, disdici prima del ${date} dalla <a href="${billingUrl()}">pagina dei pagamenti</a>. Tieni il piano fino a quel giorno. Se vuoi continuare non devi fare nulla.</p>`,
    }),
    trialEnding: (plan: string, price: string, date: string) => ({
      subject: `La prova del piano ${plan} finisce il ${date}`,
      html: `<p>La prova del piano ${plan} finisce il ${date}. Non ti addebitiamo nulla: da quel giorno torni al piano Gratis.</p><p>Se vuoi tenerlo, scegli «Termina la prova e paga ora» nella <a href="${billingUrl()}">pagina dei pagamenti</a>: ${price}.</p>`,
    }),
    cancelled: (date: string) => ({
      subject: 'Hai disdetto l’abbonamento',
      html: `<p>L’abbonamento finisce il ${date} e non ti addebitiamo più nulla. Fino a quel giorno tieni il tuo piano, poi passi al piano Gratis.</p><p>Se cambi idea puoi riattivarlo prima dalla <a href="${billingUrl()}">pagina dei pagamenti</a>.</p>`,
    }),
    ended: () => ({
      subject: 'Il tuo abbonamento è finito',
      html: `<p>Hai disdetto l’abbonamento. L’ultimo pagamento non era riuscito, quindi finisce subito: sei passato al piano Gratis e non ti addebitiamo più nulla. Se avevi già pagato dei giorni che non hai usato, te li rimborsiamo.</p>`,
    }),
    withdrawn: (
      contract: string,
      name: string,
      time: string,
      refund: string,
      email: string
    ) => ({
      subject: 'Abbiamo ricevuto il tuo recesso',
      html: `<p>Confermiamo di aver ricevuto la tua dichiarazione di recesso.</p><p>Contratto: ${contract}<br />Nome: ${name}<br />Email per la conferma: ${email}<br />Ricevuta il: ${time}</p><p>Il contratto è finito. Ti rimborsiamo ${refund} € con lo stesso mezzo di pagamento, al più tardi entro 14 giorni.</p>`,
    }),
    contract: (plan?: string, posts?: number) =>
      plan
        ? `abbonamento al piano ${plan}`
        : `pacchetto di post per X (${posts} non usati)`,
  },
  en: {
    day: (date: Date) => dayjs(date).format('D MMM YYYY'),
    amount: (value: number) => value.toFixed(2),
    price: ({ price, period }: Plan) =>
      `€${price.toFixed(2)} ${
        period === 'YEARLY' ? 'a year' : 'a month'
      }, VAT included`,
    withdrawal: (startNow: boolean) =>
      `<p><b>Right of withdrawal.</b> If you bought as a consumer you can withdraw within 14 days from today, without giving a reason, with "Withdraw from contract here" on the <a href="${billingUrl()}">billing page</a>. ${
        startNow
          ? 'You asked to start the service at once: if you withdraw, we refund the part you have not used.'
          : 'If you withdraw, we refund everything.'
      }</p>${terms('Terms of Service')}`,
    confirmed: (plan: string, price: string, date: string) => ({
      subject: `The ${plan} plan is active`,
      html: `<p>You started the ${plan} plan: ${price}.</p><p>It renews by itself on ${date}. You can cancel at any time from the <a href="${billingUrl()}">billing page</a>: you keep the plan until the end of the period you have paid.</p>`,
    }),
    pack: (posts: number, price: string) => ({
      subject: `You bought ${posts} posts for X`,
      html: `<p>We added ${posts} posts for X to your workspace, for €${price}, VAT included. They do not expire.</p>`,
    }),
    renewal: (plan: string, price: string, date: string) => ({
      subject: `The ${plan} plan renews on ${date}`,
      html: `<p>On ${date} the ${plan} plan renews by itself: ${price}.</p><p>If you do not want to renew it, cancel before ${date} from the <a href="${billingUrl()}">billing page</a>. You keep the plan until that day. If you want to continue you do not have to do anything.</p>`,
    }),
    trialEnding: (plan: string, price: string, date: string) => ({
      subject: `Your trial of the ${plan} plan ends on ${date}`,
      html: `<p>Your trial of the ${plan} plan ends on ${date}. Nothing is charged: from that day you are back on the Free plan.</p><p>If you want to keep it, choose "End trial and pay now" on the <a href="${billingUrl()}">billing page</a>: ${price}.</p>`,
    }),
    cancelled: (date: string) => ({
      subject: 'You cancelled your subscription',
      html: `<p>Your subscription ends on ${date} and nothing more is charged. You keep your plan until that day, then you move to the Free plan.</p><p>If you change your mind you can reactivate it before then from the <a href="${billingUrl()}">billing page</a>.</p>`,
    }),
    ended: () => ({
      subject: 'Your subscription has ended',
      html: `<p>You cancelled your subscription. The last payment had failed, so it ends at once: you are on the Free plan and nothing more is charged. If you had already paid for days you did not use, we refund them.</p>`,
    }),
    withdrawn: (
      contract: string,
      name: string,
      time: string,
      refund: string,
      email: string
    ) => ({
      subject: 'We received your withdrawal',
      html: `<p>We confirm that we received your withdrawal statement.</p><p>Contract: ${contract}<br />Name: ${name}<br />Email for the receipt: ${email}<br />Received on: ${time}</p><p>The contract has ended. We refund €${refund} with the same means of payment, within 14 days at the latest.</p>`,
    }),
    contract: (plan?: string, posts?: number) =>
      plan
        ? `subscription to the ${plan} plan`
        : `pack of posts for X (${posts} not used)`,
  },
};

// What the law asks to put in writing about a paid plan. It goes to the owners
// of the workspace whatever their notification settings, and never throws: part
// of it is sent by payment webhooks.
@Injectable()
export class BillingEmailService {
  constructor(
    private _notificationService: NotificationService,
    private _organizationService: OrganizationService
  ) {}

  private texts(language?: string) {
    return language === 'it' ? texts.it : texts.en;
  }

  private async send(
    organizationId: string,
    { subject, html }: { subject: string; html: string }
  ) {
    try {
      const team = await this._organizationService.getTeam(organizationId);
      for (const { user } of (team?.users || []).filter(
        (p) => p.role === 'SUPERADMIN'
      )) {
        await this._notificationService.sendEmail(user.email, subject, html);
      }
    } catch (err) {
      console.error('billing_email_failed', { organizationId, subject }, err);
    }
  }

  confirmed(
    organizationId: string,
    language: string | undefined,
    plan: Plan,
    startNow: boolean
  ) {
    const t = this.texts(language);
    const { subject, html } = t.confirmed(
      plan.name,
      t.price(plan),
      t.day(plan.date)
    );
    return this.send(organizationId, {
      subject,
      html: html + t.withdrawal(startNow),
    });
  }

  packBought(
    organizationId: string,
    language: string | undefined,
    posts: number,
    price: number,
    startNow: boolean
  ) {
    const t = this.texts(language);
    const { subject, html } = t.pack(posts, String(price));
    return this.send(organizationId, {
      subject,
      html: html + t.withdrawal(startNow),
    });
  }

  renewal(organizationId: string, language: string | undefined, plan: Plan) {
    const t = this.texts(language);
    return this.send(
      organizationId,
      t.renewal(plan.name, t.price(plan), t.day(plan.date))
    );
  }

  trialEnding(
    organizationId: string,
    language: string | undefined,
    plan: Plan
  ) {
    const t = this.texts(language);
    return this.send(
      organizationId,
      t.trialEnding(plan.name, t.price(plan), t.day(plan.date))
    );
  }

  cancelled(organizationId: string, language: string | undefined, date: Date) {
    const t = this.texts(language);
    return this.send(
      organizationId,
      dayjs(date).isAfter(dayjs()) ? t.cancelled(t.day(date)) : t.ended()
    );
  }

  // Money of the customer that no code gives back: the business is told
  async refundByHand(organizationId: string, customer: string, amount: number) {
    try {
      await this._notificationService.sendEmail(
        process.env.EMAIL_FROM_ADDRESS!,
        `Refund ${amount.toFixed(2)} by hand`,
        `<p>Workspace: ${organizationId}<br />Stripe customer: ${customer}<br />Not used and not refunded: ${amount.toFixed(
          2
        )}</p><p>The subscription has ended. Check on Stripe what was already refunded, then refund the rest.</p>`
      );
    } catch (err) {
      console.error('billing_email_failed', { organizationId, amount }, err);
    }
  }

  // The receipt with the statement, its date and its time. The business gets a
  // copy that says if something has to be refunded by hand.
  async withdrawn(
    { name, email, language }: BillingWithdrawalDto,
    withdrawal: PaymentWithdrawal & { refunded: number },
    organizationId: string
  ) {
    const t = this.texts(language);
    const time = `${t.day(new Date())}, ${dayjs()
      .tz('Europe/Rome')
      .format('HH:mm:ss')} (Europe/Rome)`;
    const refund = withdrawal.refund.toFixed(2);
    const { subject, html } = t.withdrawn(
      t.contract(
        withdrawal.tier && pricing[withdrawal.tier].name,
        withdrawal.posts
      ),
      escape(name),
      time,
      t.amount(withdrawal.refund),
      escape(email)
    );
    const missing = withdrawal.refund - withdrawal.refunded;
    try {
      await this._notificationService.sendEmail(email, subject, html);
      await this._notificationService.sendEmail(
        process.env.EMAIL_FROM_ADDRESS!,
        missing > 0
          ? `Withdrawal: refund ${missing.toFixed(2)} by hand`
          : 'Withdrawal received and refunded',
        `<p>Workspace: ${organizationId}<br />Contract: ${
          withdrawal.id
        }<br />Refund due: ${refund}<br />Refunded: ${withdrawal.refunded.toFixed(
          2
        )}<br />Check on Stripe what was already refunded.</p>${html}`,
        email
      );
    } catch (err) {
      console.error('billing_email_failed', { organizationId, subject }, err);
    }
  }
}
