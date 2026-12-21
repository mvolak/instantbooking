# Redpoint: requests from the clinic team (Dec 2026)

Feedback from reception, Alice and Lucie, compared with what the Redpoint booking system (redpoint-clinic, `booking/` and `/rezervace/admin`) already does. Most requests concern the booking system and the academy, not the AI assistant. Where a request touches the AI assistant, it is noted.

Legend: **Exists**, the feature is there (sometimes only configuration is missing); **Partial**, part of it is there; **New**, nothing like it exists yet.

## 1. Reception

| # | Request (shortened) | Today | Gap and proposal | Size |
|---|---|---|---|---|
| R1 | Control over which times can be booked online: add new times, or stop online booking | **Partial.** Settings › public mode: automatic / request only / paused (whole clinic). Working hours, dated exceptions (closed, custom hours) and blocks per therapist | Add an online-booking switch **per therapist and per service**, so that e.g. one therapist can be booked only by reception. Show reception where to add extra times (custom hours) | S |
| R2 | Automatic reply: tick acute vs. long-term pain; for long-term, an online questionnaire that must be filled in before continuing and goes to reception | **New** | This is **health data** (GDPR art. 9). Today the system deliberately stores no health data, and the AI assistant must not ask about symptoms. Proposal: (a) acute vs. long-term as a **choice of service** ("Akutní obtíže" / "Dlouhodobé obtíže"), not as free text; (b) the questionnaire as a separate, secured module (consent, access only for therapists and reception, retention period, audit). It is not sent by email: reception is notified and opens it in the admin. **Needs a decision on health data first** (see D1) | L |
| R3 | Reception enters clients by hand | **Exists.** Klienti › Nový klient; manual bookings in Rezervace › Nová | Probably covered by R6. Confirm with reception what is missing | — |
| R4 | Missing therapy for 25 and 55 minutes | **Exists as configuration.** Services have a duration and a per-therapist override. New services come only from the clinic setup Excel | Add the two services. Also add **"New service"** to the admin catalogue, so the clinic doesn't depend on the Excel import | S |
| R5 | Select several free times at once (e.g. 5× 25 min + 1× 55 min), then produce one list of the dates and send it after confirmation | **New.** The staff form books one time | **Series booking** in the staff form: a basket of times (different services allowed), booked together, then **one email listing all dates** with a management link | M |
| R6 | Link to the client register; entering clients is slow (name and contact typed every time) | **Partial.** The register exists (MemberPro import, search). The staff booking form still asks for name, phone and email, and bookings are not linked to the register | **Client search in the booking form** (name, phone, MemberPro ID): it prefills the contact and links the booking to the client. The client card then shows the booking history | M |
| R7 | Schedule: all therapists at once, each one distinguishable, with all blocks | **Partial.** Calendar day/week, either all therapists or one, as a list. Blocks are visible only on each therapist's schedule page | **Day grid with a column per therapist**: bookings coloured by therapist, blocks, breaks, leave and groups in grey/black. The same view answers Alice's A3 | M |
| R8 | Bulk blocks, e.g. admin time every Wednesday at 14:00 | **New.** Blocks are one-off | **Recurring blocks** (weekly or every N weeks, until a date, one or several therapists). Conflicts with existing bookings are listed, never overwritten | S |
| R9 | Groups shown and blocked (black boxes in MemberPro) | **New** | Short term: a block type **"Skupina"** with a name, shown in black and combined with R8 for regular groups. If groups ever need online sign-up with capacity, that is a separate, larger feature | S |

## 2. Alice

| # | Request | Today | Gap and proposal | Size |
|---|---|---|---|---|
| A1 | E-shop: black-and-white photo variant, and feedback on the photos | Website, not booking | Needs clarification: which e-shop (it is not in redpoint-clinic), and whose photos? | ? |
| A2 | Agree on reception's needs | — | This document is the first step; go through section 1 with reception | — |
| A3 | Physiotherapists: one day overview of all physios who are in | **Partial** | Same as R7 | (R7) |
| A4 | Storing documents and forms for a patient | **New** | Health data again. A private, encrypted store per client, with role access, audit and retention. Depends on D1 | M–L |
| A5 | Saving and filling in the "NT" form: how? | **New** | Needs clarification of what the NT form is. Probably the same module as R2/A4 | ? |
| A6 | Occupancy and efficiency of physios | **Partial.** Přehled shows counts per period | **Utilisation report**: booked vs. working minutes per therapist, no-shows, cancellations, new vs. returning clients; filters by week and month; export | S–M |
| A7 | Payments at reception | **New** | Record a payment against a booking (cash, card, transfer, amount, who took it), with a daily total. Card terminal integration later, if needed. Invoices and receipts are tied to D3 | M |

## 3. Lucie (academy)

| # | Request | Today | Gap and proposal | Size |
|---|---|---|---|---|
| L1 | Payments for courses | **New.** Registrations have the states new / confirmed / cancelled | Bank transfer with a **QR payment** (Czech standard) and a variable symbol per registration, matched automatically through the bank's API (e.g. Fio). A card gateway (GoPay, Comgate, Stripe) can be added later | M |
| L2 | Invoices for courses | **New** | Don't build invoicing: connect an invoicing service (Fakturoid or iDoklad API) that issues the invoice when a payment arrives. Depends on D3 | M |
| L3 | Bulletin for physiotherapists | **New** | Best served by a newsletter tool (e.g. Ecomail, Mailchimp) with consent and unsubscribe. From our side: an export of course participants with marketing consent | S |
| L4 | Overview of course occupancy | **Partial.** Counts per course and state in Přihlášky | Add **capacity per course**, free places, a waiting list, and "full" shown on the website | S |
| L5 | Send course information after payment | **Partial.** Sending a link per registration exists (by hand) | Automatic email when the payment is matched (L1): course details, invoice (L2) | S (after L1) |

## 4. Proposed order

**Phase 1: quick wins (small, no new decisions)**

R4 (25/55-minute services and "New service"), R8 (recurring blocks), R9 (group blocks), R1 (online booking per therapist or service), L4 (course capacity).

**Phase 2: reception workflow**

R6 (client search in the booking form), R7/A3 (day grid for all therapists), R5 (series booking with one summary email), A6 (utilisation report).

**Phase 3: money**

A7 (payments at reception), L1 (course payments), L2 (invoices through a service), L5 (automatic course info).

**Phase 4: health data, only after D1**

R2 (triage and questionnaire), A4 (documents), A5 (NT form).

**Outside the booking system:** A1 (e-shop photos), L3 (newsletter tool), A2 (process).

The AI assistant track (M6.6 booking through chat apps, M7, M8) continues in parallel. Phase 2 makes M8 (the AI assistant for reception) more useful, because the AI assistant can only do what the system itself can.

## 5. Decisions and questions

| # | Question | For |
|---|---|---|
| D1 | Will the clinic store health data (questionnaires, documents, NT form) in this system? That needs a legal basis, a privacy notice update, encryption, role access, retention rules and possibly a DPIA. The alternative is to keep it in the current tool | Clinic management |
| D2 | Who builds the booking features in redpoint-clinic: us, Vojta, or both? Agree on the branch and review flow, because `main` deploys the live site | Michal + Vojta |
| D3 | Which accounting or invoicing tool does the clinic use today? Is reception payment by card terminal, cash or both? | Clinic / accountant |
| Q1 | What is the "NT" form? | Alice |
| Q2 | Which e-shop is meant in A1, and whose photos? | Alice |
| Q3 | What exactly is a "group": a therapist's time blocked for a group lesson, or a session clients sign up for? | Reception |
| Q4 | For R5: should the patient confirm the series (email code), or does reception confirm it on their behalf? | Reception |
