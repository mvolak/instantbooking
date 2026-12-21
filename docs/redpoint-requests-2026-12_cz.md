# Redpoint: požadavky týmu kliniky (prosinec 2026)

Podněty od recepce, Alice a Lucie, porovnané s tím, co rezervační systém Redpoint (`/rezervace` a administrace `/rezervace/admin`) umí už dnes. Většina požadavků se týká rezervačního systému a akademie, nikoli AI asistenta. Kde se požadavek AI dotýká, je to uvedeno.

Legenda: **Existuje**, funkce už je (někdy chybí jen nastavení); **Částečně**, část funkce existuje; **Nové**, zatím nic takového není.

## 1. Recepce

| # | Požadavek (zkráceně) | Dnes | Co chybí a návrh | Rozsah |
|---|---|---|---|---|
| R1 | Kontrola nad termíny pro online objednávání: vypsat nové termíny, nebo online objednávání zastavit | **Částečně.** Nastavení › režim objednávání: automaticky / jen žádost / pozastaveno (pro celou kliniku). Pracovní doba, výjimky (zavřeno, upravená doba) a blokace pro každého terapeuta | Přidat vypínač online objednávání **pro jednotlivého terapeuta a jednotlivou službu**, aby se např. k jednomu terapeutovi dalo objednat jen přes recepci. Ukázat recepci, kde vypsat termíny navíc (upravená pracovní doba) | S |
| R2 | Automatická odpověď: zaškrtnout akutní, nebo dlouhodobou bolest; u dlouhodobé online dotazník, bez jehož vyplnění klient nepokračuje a který se pošle recepci | **Nové** | Jde o **zdravotní údaje** (čl. 9 GDPR). Systém dnes záměrně žádné zdravotní údaje neukládá a AI asistent se na potíže ptát nesmí. Návrh: (a) akutní, nebo dlouhodobé potíže jako **volba služby** („Akutní obtíže“ / „Dlouhodobé obtíže“), ne jako volný text; (b) dotazník jako samostatný zabezpečený modul (souhlas, přístup jen pro terapeuty a recepci, doba uchování, záznam přístupů). Dotazník se neposílá e-mailem: recepce dostane upozornění a otevře ho v administraci. **Nejdřív je potřeba rozhodnout o zdravotních údajích** (viz D1) | L |
| R3 | Ruční zadávání klientů z pozice recepce | **Existuje.** Klienti › Nový klient; ruční rezervace v Rezervace › Nová | Nejspíš to vyřeší R6. Ověřit s recepcí, co přesně chybí | — |
| R4 | Chybí terapie na 25 a 55 minut | **Existuje jako nastavení.** Služby mají délku, kterou lze terapeutovi upravit. Nové služby ale zatím vznikají jen importem nastavení kliniky z Excelu | Doplnit obě služby. Do katalogu v administraci přidat i tlačítko **„Nová služba“**, aby klinika nebyla závislá na importu z Excelu | S |
| R5 | Vybrat více volných termínů najednou (např. 5× 25 min a 1× 55 min), vytvořit z nich soupis termínů a po potvrzení ho poslat | **Nové.** Formulář pro recepci rezervuje jeden termín | **Hromadná rezervace** ve formuláři recepce: „košík“ termínů (i různých služeb) se zarezervuje najednou a klient dostane **jeden e-mail se soupisem všech termínů** a odkazem na správu | M |
| R6 | Chybí propojení s kartotékou klientů; zadávání je zdlouhavé (jméno a kontakt pokaždé znovu) | **Částečně.** Kartotéka existuje (import z MemberPro, vyhledávání). Formulář rezervace ale stále chce jméno, telefon a e-mail a rezervace se s kartotékou nepropojí | **Vyhledání klienta přímo ve formuláři rezervace** (jméno, telefon, ID z MemberPro): předvyplní kontakt a propojí rezervaci s klientem. Karta klienta pak ukáže historii jeho rezervací | M |
| R7 | Rozvrh: všichni terapeuti najednou, rozlišení terapeutů a zobrazení všech blokací | **Částečně.** Kalendář po dnech a týdnech, pro všechny terapeuty nebo jednoho, ale jako seznam. Blokace jsou vidět jen v rozvrhu jednotlivého terapeuta | **Denní mřížka se sloupcem pro každého terapeuta**: rezervace barevně podle terapeuta, blokace, pauzy, dovolené a skupiny šedě či černě. Stejný pohled splní i požadavek Alice A3 | M |
| R8 | Hromadné blokace, např. administrativa každou středu ve 14 h | **Nové.** Blokace jsou jen jednorázové | **Opakované blokace** (každý týden nebo každý N-tý týden, do zvoleného data, pro jednoho i více terapeutů). Střety s existujícími rezervacemi se vypíšou, nikdy se nepřepíšou | S |
| R9 | Zobrazení a blokace skupin (černá políčka jako v MemberPro) | **Nové** | Krátkodobě: typ blokace **„Skupina“** s názvem, zobrazený černě, v kombinaci s R8 pro pravidelné skupiny. Pokud by se na skupiny měli klienti přihlašovat online s kapacitou, je to samostatná, větší funkce | S |

## 2. Alice

| # | Požadavek | Dnes | Co chybí a návrh | Rozsah |
|---|---|---|---|---|
| A1 | E-shop: černobílá varianta fotek a zpětná vazba na realizované fotky | Týká se webu, ne rezervací | Potřebujeme upřesnit: o jaký e-shop jde (na současném webu není) a o čí fotky? | ? |
| A2 | Vykomunikovat potřeby recepce | — | Tento dokument je první krok; projít oddíl 1 s recepcí | — |
| A3 | Fyzioterapeuti: přehled obsazenosti všech přítomných fyzioterapeutů v jednom dni | **Částečně** | Stejné jako R7 | (R7) |
| A4 | Ukládání dokumentů a formulářů k pacientovi | **Nové** | Opět zdravotní údaje. Soukromé šifrované úložiště u každého klienta, s přístupem podle rolí, záznamem přístupů a dobou uchování. Závisí na D1 | M–L |
| A5 | Ukládání a vyplňování formuláře „NT“: jak? | **Nové** | Potřebujeme upřesnit, co je formulář NT. Nejspíš stejný modul jako R2/A4 | ? |
| A6 | Obsazenost a efektivita fyzioterapeutů | **Částečně.** Přehled ukazuje počty za období | **Přehled vytížení**: rezervované minuty proti odpracovaným pro každého terapeuta, nedostavení, storna, noví a stávající klienti; filtr po týdnech a měsících; export | S–M |
| A7 | Platby na recepci | **Nové** | Zaznamenat platbu k rezervaci (hotově, kartou, převodem, částka, kdo ji přijal) a denní souhrn. Napojení platebního terminálu až později, pokud bude potřeba. Faktury a účtenky souvisí s D3 | M |

## 3. Lucie (akademie)

| # | Požadavek | Dnes | Co chybí a návrh | Rozsah |
|---|---|---|---|---|
| L1 | Platby za kurzy | **Nové.** Přihlášky mají stav nová / potvrzená / zrušená | Platba převodem s **QR platbou** a variabilním symbolem pro každou přihlášku, automaticky spárovaná přes API banky (např. Fio). Platební brána pro karty (GoPay, Comgate, Stripe) může přijít později | M |
| L2 | Tvorba faktur za kurzy | **Nové** | Fakturaci nestavět vlastní: napojit fakturační službu (Fakturoid nebo iDoklad), která fakturu vystaví po přijetí platby. Závisí na D3 | M |
| L3 | Odesílání bulletinu pro fyzioterapeuty | **Nové** | Nejlépe přes nástroj na newslettery (např. Ecomail, Mailchimp) se souhlasy a odhlášením. Z naší strany: export účastníků kurzů, kteří dali souhlas se zasíláním | S |
| L4 | Přehled obsazenosti kurzů | **Částečně.** Počty podle kurzu a stavu v Přihláškách | Doplnit **kapacitu kurzu**, volná místa, náhradníky a na webu zobrazit „obsazeno“ | S |
| L5 | Odeslání informací ke kurzu po zaplacení | **Částečně.** Odeslání odkazu k přihlášce existuje (ručně) | Automatický e-mail po spárování platby (L1): informace ke kurzu a faktura (L2) | S (po L1) |

## 4. Navrhované pořadí

**Fáze 1: rychlá vylepšení (malá, bez nových rozhodnutí)**

R4 (služby na 25 a 55 min a tlačítko „Nová služba“), R8 (opakované blokace), R9 (blokace skupin), R1 (online objednávání pro terapeuta nebo službu), L4 (kapacita kurzů).

**Fáze 2: práce recepce**

R6 (vyhledání klienta ve formuláři rezervace), R7/A3 (denní mřížka všech terapeutů), R5 (hromadná rezervace s jedním souhrnným e-mailem), A6 (přehled vytížení).

**Fáze 3: peníze**

A7 (platby na recepci), L1 (platby za kurzy), L2 (faktury přes fakturační službu), L5 (automatické informace ke kurzu).

**Fáze 4: zdravotní údaje, až po rozhodnutí D1**

R2 (rozlišení potíží a dotazník), A4 (dokumenty), A5 (formulář NT).

**Mimo rezervační systém:** A1 (fotky v e-shopu), L3 (nástroj na newslettery), A2 (domluva postupu).

Vývoj AI asistenta (rezervace přes chatovací aplikace, později asistent pro recepci) pokračuje souběžně. Fáze 2 mu pomůže, protože asistent umí jen to, co umí samotný systém.

## 5. Rozhodnutí a otázky

| # | Otázka | Pro koho |
|---|---|---|
| D1 | Bude klinika ukládat zdravotní údaje (dotazníky, dokumenty, formulář NT) v tomto systému? Vyžaduje to právní základ, úpravu informací o zpracování osobních údajů, šifrování, přístup podle rolí, pravidla uchování a případně posouzení vlivu (DPIA). Alternativou je nechat je v současném nástroji | Vedení kliniky |
| D2 | Kdo bude funkce rezervačního systému vyvíjet: my, Vojta, nebo společně? Je potřeba domluvit postup úprav a jejich kontroly, protože z hlavní větve kódu se nasazuje ostrý web | Michal + Vojta |
| D3 | Jaký účetní či fakturační nástroj klinika dnes používá? Platí se na recepci kartou přes terminál, hotově, nebo obojím? | Klinika / účetní |
| Q1 | Co je formulář „NT“? | Alice |
| Q2 | O jaký e-shop v bodě A1 jde a o čí fotky? | Alice |
| Q3 | Co přesně je „skupina“: čas terapeuta zablokovaný pro skupinovou lekci, nebo lekce, na kterou se klienti přihlašují? | Recepce |
| Q4 | U R5: má hromadnou rezervaci potvrdit klient (kódem z e-mailu), nebo ji za něj potvrdí recepce? | Recepce |
