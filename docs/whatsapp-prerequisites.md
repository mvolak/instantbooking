# WhatsApp: prerequisites for Redpoint (M6.6d)

These are steps for the clinic to start now, alongside development. They take days to weeks
(business verification), and the code doesn't need them until 6.6d. Researched on
20 Dec 2026 from Meta's documentation and secondary sources. Items marked *unverified* need
checking in Meta's own screens.

**Who owns what:** the **clinic's** business owns every account. Developers get access as
people or partners in the clinic's portfolio, never the other way round.

## 1. Accounts

- [ ] **Meta Business portfolio** (business.facebook.com) owned by the clinic. The owner
      (jednatel) is admin. Add the developer as a person with partial access.
- [ ] **Meta developer account** and an **app** created *inside the clinic's portfolio*,
      with the use case "Connect with customers through WhatsApp". This creates the
      WhatsApp Business Account (WABA) and a free **test number**.

## 2. Business verification (start first: it takes the longest)

- [ ] In the portfolio's Security Center. Typical documents for a Czech company:
      a **commercial register extract** (s.r.o.) or **trade register extract** (OSVČ), plus a
      document showing the same legal name and address. *Unverified: Meta's exact Czech list.*
- [ ] The legal name and address must **match the website**. Use an email on the clinic's own
      domain, or verify the domain in the portfolio.
- [ ] Duration: "several days", no fixed time.
- What it unlocks:
  - more than 250 people a day in business-started messages (verification raises it to 2,000);
  - more phone numbers;
  - the blue tick;
  - registering production numbers, which some Meta pages say needs verification.

## 3. Phone number

- [ ] A number the clinic owns that can receive an **SMS or a voice call** with the code. A
      landline works by voice call.
- [ ] It **must not be active in the WhatsApp or WhatsApp Business app**. If it is, it must be
      deleted there first. Keeping both on one number ("coexistence") needs Meta's Embedded
      Signup, which apparently isn't available when the clinic uses its own app. Simplest:
      a **new number** just for the assistant.
- [ ] **Display name** (for example "Redpoint Clinic"). Meta reviews it, and it is shown only
      after approval.
- [ ] A 6-digit **two-step verification PIN**. Keep it with the clinic's credentials.

## 4. Tokens and webhook (with the developer)

- [ ] A **system user** in the portfolio, assigned to the app and the WABA, with a
      never-expiring token with `whatsapp_business_messaging` and
      `whatsapp_business_management`. It goes straight into Vercel env vars, never into chat
      or email.
- [ ] The app secret and a self-chosen verify token, also into env vars. The webhook URL
      (`/api/webhooks/whatsapp`) is registered and the app subscribed to the WABA.
- [ ] **No App Review** is needed when the clinic only messages from its own WABA.

## 5. Rules that shape the assistant

- **24-hour window:** free-form replies (what the assistant does) are allowed for 24 h after
  the patient's last message. Outside it, only Meta-approved **templates** (for example
  reminders, category "utility").
- **AI policy (since 15 Jan 2026):** general-purpose AI assistants are banned. A
  business-specific **booking assistant is allowed**. *Unverified: exact wording;
  secondary sources only.*
- **Way to a human:** the assistant must offer a clear path to a person, for example the
  reception's phone or email in its replies.
- **Opt-in and STOP:** the clinic messages first only with consent, and must honour stop
  requests. The assistant already handles STOP.
- **Health data:** no symptoms or diagnoses in the chat (GDPR Art. 9). Our assistant already
  refuses, and handoff mode keeps all personal details in the website form.

## 6. Costs (per message since July 2025)

- Messages from patients: free.
- Assistant replies: **1,000 free service messages a month per number**, then charged
  (since 1 Oct 2026). Utility templates are charged too, even inside the window.
- Czechia is in the "Rest of Central & Eastern Europe" group: roughly **$0.02 per utility**
  and **$0.09 per marketing** template. *Unverified: Meta's official rate card.*
- For a clinic's booking volume, likely a few euros a month or less.

## 7. Privacy

- [ ] Add WhatsApp (Meta) to the privacy notice as a channel. Meta processes the messages.
      *Unverified: Meta's exact GDPR role under the WhatsApp Business data processing
      terms.*
- [ ] The data processing agreement with the LLM vendor (Anthropic) is already on the list of
      shared prerequisites.

## Sources

- Get started: https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started
- Webhooks: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview
- Permissions: https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions
- Messaging limits: https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits
- Pricing: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- Display names: https://developers.facebook.com/documentation/business-messaging/whatsapp/display-names
- Coexistence: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
- Business policy: https://whatsappbusiness.com/policy/
- AI chatbot terms: https://techcrunch.com/2025/10/18/whatssapp-changes-its-terms-to-bar-general-purpose-chatbots-from-its-platform/
