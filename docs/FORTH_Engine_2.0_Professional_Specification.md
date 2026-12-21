# FORTH Engine 2.0
## Running Intelligence & Adaptive Training Architecture

**Verzió:** 2.0 – fejlesztési specifikáció / 2026. december 21.\
**Projekt:** FORTH · Dashboard\
**Nyelv:** magyar műszaki dokumentáció, angol API-, típusséma- és felületmegnevezések\
**Állapot:** megtervezve, nem implementálva; kezdeti algoritmusparaméterek validálásra várnak.

> A FORTH célja: személyre szabott kültéri futóedzés-programot készíteni, folyamatosan tanulni a tényleges teljesítményből, több egyidejű célt összehangolni, és maximalizálni a hosszú távon fenntartható fejlődés lehetőségét. Nem diagnosztikai eszköz, nem sérülés-előrejelző, nem nyújt garantált sporteredményt, és nem tesz minden edzést maximális intenzitásúvá.

Ez a specifikáció a FORTH Engine v1.0 (2026. december 20.), a System Architecture v1.0 és a Complete Specification v1.0 alapjaira épül. A most jóváhagyott futásspecifikus döntések felülírják az érintett korábbi szabályokat; a Dashboard megjelenése, szokáskövetése, adatvédelme és a nem módosított funkciók megmaradnak. A dokumentum nem Runna felületének vagy nem nyilvános algoritmusainak másolata: a saját motor tervezési terve. A képernyőképek funkcionális inspirációt adtak.

## Tartalom

1. Termékdöntések, hatókör és prioritások
2. Rendszerarchitektúra, életciklus
3. Integráció, történeti adatbetöltés és normalizálás
4. Sportolói profil, célrendszer és kalibráció
5. Futóteljesítmény, tempó- és intenzitásmotor
6. Terhelési modell, regeneráció, több sport
7. Periodizáció (hosszú táv és gördülő terv)
8. Parametrikus edzésgenerátor
9. Többcélú naptár-optimalizáló
10. Edzés-összerendelés és szakaszszintű elemzés
11. Adaptáció, automatikus változtatások, kihagyások
12. Coach Insight, Progress, becslések és Forth Score
13. Adatmodell, service/API-szerződés
14. Hatékonyság, üzemeltetés és adatvédelem
15. Konfiguráció, végrehajtási nyomvonal, validálás és roadmap
16. Kutatási források, korlátok és nyitott döntések

---

# 1. Elfogadott termékdöntések

| Terület | Követelmény |
|---|---|
| Fő irány | Futásközpontú, de a többi sport hatását is kezelő motor. |
| Futóplatform | Kizárólag kültéri edzéstervezés. Futópadhoz nem generál tervet. Más forrásból érkező beltéri futás történetként külön jelölhető, nem kerül kültéri pace-kalibrációba. |
| Célok | Több, egyszerre aktív cél; elsődleges és másodlagos versenycél, folyamatos fejlesztési cél. Egyetlen közös program. |
| Módok | Automatic, Guided, Manual. Guided célverseny nélküli fejlesztésre is, konkrét fejlődési fókuszokkal. |
| Preferenciák | Felhasználó által engedélyezett/letiltott edzéstípusok, időkeret, napok, edzésmennyiség, nehézség külön változó. |
| Történet | Minden jogszerűen és technikailag elérhető edzéselőzmény felhasználása, a friss adatokkal külön kalibrálva. |
| Profil | Historical Analysis + Manual Assessment + Calibration Period; benchmark csak indokoltan, választható, nincs kötelező maximális teszt. |
| Edzésstruktúra | Távolság/idő, warm-up, fő rész, ismétlés, pihenő, cool-down, pace/effort/HR-kontextus; automatikusan variálható. |
| Tervezési horizont | Makrociklus teljes áttekintése, edzésblokkok, gördülő 28 napos (14–28 nap állítható) részletes terv; 7 napos működési fókusz. |
| Adaptáció | Kisebb változás automatikus az előzetesen elfogadott policy határain belül; nagyobb változás csak jóváhagyással. |
| Kihagyások | Felismerés + Reschedule, Skip, Replace, hosszabb szünet után Recalibrate. Nem automatikus terhelésadósság-pótlás. |
| Néptánc | Szerkeszthető ismétlődő/többnapos és egyedi esemény. KIZÁRÓLAG az eseményt megelőző napon nincs futás. Sem időtartam, sem intenzitás-visszajelzés nem kötelező; alapból nem hard day. |
| Napi edzések | Több edzés is lehetséges, v1 induló cap 2 ütemezett főedzés/nap; kompatibilitás és időkeret mellett. |
| Erőnlét | Első kiadásban felső/alsó/full body/core, A/B saját rutin, idő- és terhelési címkék; gyakorlat/sorozat/ismétlés/súly generálása és progressziója későbbi kiadás. |
| Visszajelzés | Minden edzés után opcionális rövid kérdés (effort, komfortos beszéd, körülmények, panasz). Nem kötelező kitölteni; a néptáncra nem jelenik meg. |
| Coach Insight | Adatvezérelt rövid, személyre szabott edzői értékelés, minden tényleges edzés után, ha elegendő adat. |
| Prediction | Jelenlegi versenyidő-becslés legfeljebb tájékoztató, külön opt-in; NINCS célidő-elérhetőség minősítése, nincs cél automatikus átírása. |
| Számítás | Determinisztikus, szerveroldali, tesztelhető; nem külső LLM-re bízott edzésadag. |

### 1.1 A v1.0 és 2.0 közötti szabályütközések feloldása

- Egyenrangú sportütemezés helyett a felület alapértelmezett fejlesztési profilja Running-first. A felhasználói célprioritás felülbírálhatja a fókuszt, a hard constraintet nem.
- A korábbi péntek–szombat–vasárnap / esemény ±1 napos hard-buffer helyett csak dance_date−1 napon **minden tervezett futás tiltott**; a dance_date és azt követő nap nem tiltott pusztán a tánc miatt. A tánc nem növeli önkényesen a mérhető terhelést. Más, valós időütközés, aktuális guard vagy önjelzés továbbra is számít.
- Az egy főedzés/nap helyett a kompatibilitásvizsgálat szerint maximum két; nincs két hard session ugyanazon a napon, nincs automatikus két futás egy napra első kiadásban.
- Korábbi „minden revíziót approve” helyett osztályozott AUTO/REVIEW/BLOCK, változatlan audit és tranzakciós commit. A régi tervet nem írjuk át visszamenőleg. Migrate esetén az új policy elfogadásáig a régi approval mód marad.
- A korábbi 28 napos terv önállóan nem elegendő: makrociklus és blokk-stratégia tájékoztató előrejelzés, a tényleges dózis gördülő ablakban materializálódik.
- Workout actual és plan adatai változatlanul elkülönülnek. Forth Score nem a tervező optimalizációs célja; nem jutalmaz több edzést, nem büntet betegségért.

### 1.2 Nem-célok

Nem épül natív óraalkalmazás, háttérben folyamatos Huawei-pull, futópados vezérlés, orvosi diagnózis, AI-diéta, automatikus gyógyszer- vagy étrendkiegészítő-adagolás, automatikus célidő-értékelés, sérülésvalószínűség, kényszerített kemény felmérés, erőgyakorlat-generátor. Nem használunk nem igazolt adatot: pl. pulzus nélküli aktivitásból kitalált HR-zóna, időjárás nélküli hőkorrekció, ismeretlen táncpercekből load. A „maximum” fenntartható, személyre szabott fejlődési cél, nem a megengedett keretek mindenáron kitöltése.

# 2. Architektúra

## 2.1 Tizenegy funkcionális modul (egy moduláris monolit, nem 11 mikroszolgáltatás)

```mermaid
flowchart TD
  S[Intervals.icu + Manual import + user settings] --> N[Ingestion & Data Quality]
  N --> P[Athlete Profile & Goal Engine]
  N --> A[Workout Analysis]
  A --> P
  P --> M[Performance & Pace Engine]
  P --> L[Load & Recovery Engine]
  A --> L
  G[Calendar & schedule rules] --> L
  P --> T[Periodization Engine]
  M --> W[Workout Generation]
  T --> W
  W --> O[Constraint Scheduler]
  L --> O
  G --> O
  O --> D[Adaptive Decision Engine]
  A --> D
  D --> R[Revision + outbox]
  R --> UI[FORTH dashboard / calendar]
  A --> I[Coach Insight / Progress / Forth Score]
  M --> I
  L --> I
  I --> UI
  R --> X[Optional Intervals workout export]
```

| Modul | Felelőssége | Nem felelőssége |
|---|---|---|
| Ingestion | provider-adapter, backfill, dedupe, provenance, coverage | edzésterv előírása |
| Athlete/Goals | beállítás, aktuális állapot, célprioritás, személyes keretek | diagnózis |
| Performance | összevethető minták, pace anchor, teljesítménytrend | merev HR-képlet, célidő-ítélet |
| Load/Recovery | mért/becsült load szétválasztása, guard, stressz-tag | sérülési kockázat % |
| Periodization | cél- és blokkstratégia, dóziskeret | konkrét napkiosztás |
| Workout Generation | tervsablon AST, paraméterek, dózis, stimulus | időpont/aktuális engedély |
| Constraint Scheduler | minden gördülő ablak, naptár, prioritás, alternatívák | élettani valószínűség |
| Workout Analysis | planned vs actual, szakaszok, visszajelzés | terv önálló írása |
| Adaptive Decision | evidence, policy, diff, approval, revision | külső API közvetlen írása |
| Insight/Score | olvasható indoklás, trend, Forth Score, becslés | optimalizációs cél |
| Export/Jobs | jóváhagyott revíziók, retry, értesítési intent | új terv létrehozása |

**Stack-döntés (javaslat):** a meglévő TypeScript/Supabase web-architektúra megtartása. A motor pure, szerveroldali TS package. API és persistence külön réteg. Nem szükséges Python microservice, GPU, fizetős LLM vagy külön ML-platform. Elsőként determinisztikus bounded search; nagyobb felhasználói léptéken vagy nagyon komplex ütemezésnél CP-SAT adapter választható, az OR-Tools típusú megközelítés alkalmas korlátos ütemezésre [R16]. Az alkalmazás sikeres teljesítményteszt után dönthet natív solver bevezetéséről.

## 2.2 Kódstruktúra

```text
packages/
  engine-core/src/
    contracts/         # Canonical Units, Quality, DomainError
    config/            # versioned personal policy, template library
    features/          # metrics, comparison groups, data coverage
    profile/           # onboarding, routine, goals, calibration
    pace/              # easy anchors, work anchors, evidence, optional CS
    load/              # load vector, readiness guard, recovery context
    cycle/             # macro/meso/micro, budgets
    workouts/          # templates, AST, instantiate, compile, validate
    scheduling/        # candidates, feasibility, search, rank, repair
    analysis/          # dedupe-independent match and interval alignment
    adaptation/        # change classifier, AUTO/REVIEW/BLOCK
    insights/          # fact templates, score and progress
    validation/        # assertions, fixtures, replay interface
  integrations/
    intervals/         # provider I/O, adapter, export compiler
    file-import/       # own data, FIT/TCX/GPX parser adapter
apps/
  web/                 # existing PWA dashboard, on-open sync + read models
  backend/             # server actions, DB, job dispatch
tests/
  unit/ golden/ property/ integration/ replay/ security/
```

Tiszta függvények csak normalizált inputot fogadnak. IO, now(), random, jogosultság, DB, secret a backendben. Óra/idő explicit input. Konfig-verzió és template-verzió változatlan az adott futásban. A számítás UTC timestampet + felhasználó local date-et használ (kezdetben Europe/Belgrade); hétszám ISO. Mért belső egységek m, s, m/s, bpm, kg; megjelenítés min/km, km, min. Azonos bemenet + version + cutoff ugyanazt a tartalmi outputot adja, sorrend és tie-break determinisztikus.

## 2.3 Eseményvezérelt végrehajtás

| Trigger | Számítás | Mellékhatás |
|---|---|---|
| ONBOARD / INITIAL_SYNC | history coverage, profil, anchor, első stratégia | első terv mindig REVIEW |
| APP_OPEN | cached dashboard, deduplikált sync, friss changed features | nem épít minden nyitáskor új tervet |
| ACTIVITY_IMPORTED / CORRECTED | feature újraszámítás, match, analysis, guard, trend | csak érintett napok/revíziók |
| FEEDBACK_SAVED | evidence quality, load, coach analysis | új evidence ID; guard azonnal |
| WELLNESS_UPDATED | akut guard, dashboard | csak releváns tervmódosítás |
| GOALS/AVAILABILITY_CHANGED | stratégia és scheduling | jelentős diff REVIEW |
| DANCE_CHANGED | naptári constraint újraszámítás | konfliktus jelzés + szabály szerinti move/skip |
| DAY_CLOSED | eligible consistency, miss detection, trend | 24 órás türelmi ablak és hiteles sync szükséges |
| PROPOSAL_APPROVED | base revision + fresh guard validálás | atomic publish + outbox |
| POLICY_CHANGED | új policy snapshot | nincs visszadátumozás, future recheck |

Két időmetszet: history/trend/score cutoff a tegnapi local nap vége; akut guard használhat mai friss jelzést és mai valós loadot. Nincs jövőbeni actual. Minden döntéshez `known_at`, `effective_date`, `input_fingerprint` és `decision_id`. Az azonos fingerprintű újranyitás nem új evidence és nem hoz új javaslatot.

# 3. Intervals.icu, history és adatminőség

## 3.1 Lényeges integrációs tény

Az Intervals.icu maintainer guide 2026. december 21-én ellenőrzött állapota szerint a Stravából származó aktivitások tipikusan nem továbbadhatók az Intervals.icu nyilvános API-ján keresztül [R1]. A FORTH felhasználó Huawei Health / Strava / Apple Health útvonalai miatt ez konkrét kockázat: a képernyőn látható edzéselőzmény nem biztos, hogy az API-ból is elérhető. A tényleges fiókot még NEM ellenőriztük, API-kulcs nem lett bekérve, nincs sikeres élő sync állítás.

**Gate 0:** az első implementációs sprintben személyes fiókban a támogatott források, régi aktivitások száma, HR/pace stream, wellness mezők és API jogosultság ellenőrzése. Ha a régi history nem elérhető, a saját eredeti/saját fiókból jogszerűen letöltött FIT/TCX/GPX fájlokat közvetlenül a FORTH-ba importáljuk (felhasználói hozzájárulással; nem használunk korlátozás-megkerülő API-t). Kézi versenyeredmény is rögzíthető. Nincs garantált Apple Health/Huawei/GT2 közvetlen kapcsolat vagy strukturált edzés óraátvitel. Az Intervals-naptár export külön funkció, nem bizonyít óra-szinkront.

## 3.2 Dokumentált API-k (adapter contract)

Base URL: `https://intervals.icu/api/v1`. Personal API key Basic Auth, username szó szerint `API_KEY`, a titok a server secret store-ban; athlete/0 a saját fiók. Későbbi multi-user alkalmazásnál OAuth és explicit scope/consent [R1–R4]. A hívásokat csak a szerver végzi. Nem hard-code-olunk API-rate-limit kvótát; az adott válaszból olvassuk a rate header és Retry-After értékeket.

| Művelet | Endpoint / műszaki forrás | Feladat |
|---|---|---|
| Aktivitás összesítő | GET /athlete/0/activities?oldest=YYYY-MM-DD&newest=YYYY-MM-DD [R2] | dátum, sport, táv, idő, rendelkezésre álló summary |
| Wellness | GET /athlete/0/wellness?oldest=...&newest=... [R2] | igazolt napi mutatók (sleep/RHR/HRV stb. opcionális) |
| Szakaszok | GET /activity/{id}?intervals=true [R4] | részletes intervallum, ahol elérhető |
| Stream | GET /activity/{id}/streams.json?types=... [R4] | távolság, idő, HR, egyéb ténylegesen támogatott típus |
| Saját eredeti fájl | GET /activity/{id}/file vagy /fit-file [R2] | célzott fallback jogosult aktivitásnál |
| Külső terv | GET /athlete/0/events?oldest=...&newest=... | meglévő naptáresemények külön, nem actual |
| Saját terv exportja | POST /athlete/0/events/bulk?upsert=true [R3] | csak jóváhagyott saját FORTH esemény |
| Saját esemény törlése | PUT /athlete/0/events/bulk-delete [R3] | csak ellenőrzött saját external_id |
| API contract | https://intervals.icu/api/v1/docs/swagger-ui/index.html | élő OpenAPI és staging contract teszt kötelező |

A példák nem tesztelt API-hívások a személyes fiókon. Az API mezőinek elérhetőségét forrás, engedély és szerződés szabályozza. Az Intervals saját load/CTL/ATL értéke ha elérhető csak külön `provider_metric`. Nem olvasztjuk össze a FORTH sRPE-val.

## 3.3 Initial history sync

1. Felhasználó megadja a legrégebbi releváns dátumot (vagy igazolja, hogy minden hozzáférhető előzményt kér). Default bounded backfill 12 hónap, majd korábbi időszakok felhasználói history-startig; soha nem állítjuk, hogy a teljes élettörténet ismert csak egy üres lap miatt. 30/90 napos batch; naptári időszakokat fél-nyitott belső intervallumként kezelünk, API inclusive day date-t explicit adapter konvertálja. Elsőnek friss 90 nap → gyors használható baseline, régi history háttérben lazán.
2. Minden chunkhoz `coverage_manifest(source,from,to,status,record_count,capability,known_at)`. COMPLETE_FETCH azt jelenti, sikeresen lekértük a kért időszakot; nem azt, hogy minden valós edzést látunk. USER_CONFIRMED_HISTORY_COMPLETE külön.
3. Summary import minden hozzáférhető sessionre. Streams először utolsó 28–90 nap releváns easy/quality/benchmark és aktív tervhez kapcsolható futásokra. Régi rekordokhoz feature-on-demand, korlátozott raw cache. Old historyból rekord, megszokott terhelési minták és szezon összevetés; nem határozza meg önmagában a mai pace-t.
4. Backfill befejezésekor readiness állapot lehet OBSERVING, CALIBRATING vagy READY. A régi rendszerben „291 km teljesítés” jellegű adatokat nem importáljuk képernyőkép alapján valós egyedi aktivitásként; kézzel jelölt historical aggregate csak információ.
5. Új sync: app open (coalescing 10–15 perces TTL vagy kézi explicit refresh), egy aktív sync/user. Friss 14 nap overlay minden sikeres pullhoz, ritkább 90 napreconcile, javított rekordok ismét feldolgozása. Ha webhook később elérhető, csak trigger, deduplikált server fetch. Nem garantált realtime, nincs mobil háttérfeladat-kényszer.
6. Rate-limit: 429 esetén Retry-After; jitter csak I/O retryban és nem engine-randomness. 401/403: connection required / restricted, nem törlünk adatot. 5xx/timeout: backoff, meglevő cache megmarad. 0 válasz: az adott batch fetch státusz frissül, a régi rekord nem törlődik automatikusan. Törlés csak hiteles explicit provider delete vagy user action alapján; időzített reconciliation konfliktusok.
7. Adatminőség állapot: SUPPORTED, UNSUPPORTED, RESTRICTED, UNKNOWN, STALE, FAILED. Metrikánként és source-onként; pl. HR nincs -> csak táv/idő; GPS hiba -> no pace trend, measured total megjelölhető.

## 3.4 Canonical activity + provenance

```ts
type Quality = 'HIGH'|'MEDIUM'|'LOW'|'UNKNOWN';
type Sport = 'RUN_OUTDOOR'|'RUN_INDOOR'|'BIKE_INDOOR'|'HIKE'|'WALK'|
  'POOL_SWIM'|'STRENGTH'|'MOBILITY'|'FOLK_DANCE'|'OTHER';
type Observed<T> = { value: T|null; source: string; sourceKey: string;
  measuredAt: string|null; knownAt: string; quality: Quality; reasonCodes: string[] };
type Activity = {
  id: string; userId: string; source: string; upstreamSource: string|null;
  sourceId: string; localDate: string; startedAt: string|null; knownAt: string;
  sport: Sport; distanceM: Observed<number>; elapsedS: Observed<number>;
  movingS: Observed<number>; sessionS: Observed<number>; avgHrBpm: Observed<number>;
  ascentM: Observed<number>; descentM: Observed<number>; cadence: Observed<number>;
  streamTypes: string[]; context: Context; classification: ClassifiedWorkout;
  providerLoad: Observed<number>; rawFingerprint: string; dataVersion: number;
};
type Context = { terrain: 'ROAD'|'TRAIL'|'TRACK'|'HILLS'|'UNKNOWN';
  elevationQuality: Quality; weather: 'TYPICAL'|'UNUSUAL'|'UNKNOWN';
  temperatureC: number|null; windFlag: boolean|null; deviceGroup: string|null;
  routeGroup: string|null; pauseDefinition: string|null };
```

- Elapsed, moving és session duration definíció külön; session-RPE mindig következetes session definition. Nem átlagolunk különböző időalapú tempót, pace = 1000 × valid idő / valid táv. Osztó pozitív. Null külön. Edzésidő/forrás nélkül nincs mért load.
- Idősor: idő monoton; invalid, duplicate timestamp külön flag; hiányosságot nem interpoláljuk hosszú szakadásokon át. 5–10 mp rövid simítás csak displayhez vagy külön feature protocolhoz, eredeti nem írható felül. Szakasz aggregálás idővel súlyozott. Szintemelkedés forrás és zaj flag.
- GPS pace mérhetetlen megállásnál vagy 0 távolságnál; moving/mért elapsed nem cserélhető fel. Gyanús ugrás/outlier importálva audit, de nincs pozitív anchor evidence. Wrist PPG nem tökéletes, külön eszközcsoport és jelminőség [R12].
- Weather: user typical/unusual, megbízhatóan importált hő, szél, terep; nincs kötelező külön időjárás-API első kiadásban. Később opt-in weather provider, durva lokáció és idő, nem nyers GPS küldése. Megbízható körülmény nélküli tempótrend csak kvalifikált, összevethető adatokból; hőterhelésnél az effort/óvatosság elsőbbséget élvez [R14].
- Sport classification: provider sport + manual correction; RUN_OUTDOOR és treadmill szétválasztás. Ismeretlen subtype nem easy; planned match, user confirmation vagy valid lap evidence alapján. A felhasználó kézzel korrigálhatja. Fartlek/hills/trail külön protokoll; nincs univerzális szintkorrigáló pace első kiadásban.

## 3.5 Deduplikáció és coverage

Exact unique: (owner, source, source_id); revision update nem duplicate. Biztos keresztforrás-azonosító → merge canonical, source linkek megmaradnak. Heurisztikus jelölt: sport azonos, start ±2 perc, duration és distance eltérés ≤5% vagy kis abszolút tolerancia; MINDEN küszöb saját termékheurisztika. Ha nincs timestamp vagy több jelölt, REVIEW, nem automatikus merge. Legalább két párhuzamos egyező adat és egyetlen egyértelmű jelölt szükséges; kézi pipa nem kitalált GPS. Bizonytalan duplikátum a load/volume/score feldolgozásból kizárható, coverage csökken, az aktivitás látható marad.

Date coverage: KNOWN_ACTIVITY, CONFIRMED_REST, UNKNOWN, PARTIAL, PROVIDER_RESTRICTED. Eltérő rekordok azonos napon nem számolhatók kétszer, jogosan külön edzések igen. Üres API-batch önmagában UNKNOWN. Hét használható volume baseline-hoz, ha a személyes aktivitáskészlet jóváhagyott vagy konzisztensen igazolt, minden releváns session duration/distance ismert és nincs nyitott dedupe/korlátozás. `known_load` részleges összeg, nem teljes terhelés. Coverage százalék és sample counts minden feature mellett.

# 4. Athlete Profile és Goal Management

## 4.1 Onboarding és személyes állapot

Az Engine különválasztja az állandó preferenciákat, a megfigyelt képességeket és a friss körülményeket.

```ts
type Mode = 'AUTOMATIC'|'GUIDED'|'MANUAL';
type Focus = 'ENDURANCE'|'SPEED'|'AEROBIC_CAPACITY'|'THRESHOLD'|
  'RUN_EFFICIENCY'|'LONG_DISTANCE'|'HILLS'|'STRENGTH'|'MOBILITY'|'MAINTENANCE';
type Goal = {
  id: string; kind: 'RACE'|'DEVELOPMENT'|'MAINTENANCE'; sport: Sport;
  name: string; priority: 1|2|3|4|5; focusWeights: Partial<Record<Focus,number>>;
  eventDate: string|null; eventDistanceM: number|null; targetTimeS: number|null;
  status: 'ACTIVE'|'PAUSED'|'ARCHIVED'; preferredTypes: string[];
  targetSessionsPerWeek: number|null; createdAt: string; effectiveFrom: string;
};
type Profile = {
  userId: string; timeZone: string; mode: Mode; goals: Goal[];
  preferredWeekdays: number[]; dayAvailability: Availability[];
  allowedTypes: string[]; blockedTypes: string[];
  volumePreference: 'CONSERVATIVE'|'BALANCED'|'HIGHER_WITHIN_CAP';
  difficultyPreference: 'GENTLE'|'BALANCED'|'CHALLENGING_WITHIN_CAP';
  knownRoutine: Routine; restrictions: Restriction[];
  autoPolicyId: string|null; allowBenchmarks: boolean; allowOptionalEstimate: boolean;
};
```

Onboarding: sportoló kiválasztja a célokat, preferenciát, mely napok, napi időkeret, opcionális fix események, korábbi versenyek, rutinszint, jelenlegi korlátozások és tempóinformáció forrása, engedélyezett edzéstípusok. Egyéni testsúly/testzsír csak Dashboard metrika (nem edzésintenzitás-katalizátor, nem Forth Score javítás). A korábbi maraton tapasztalat, nem mai fitness-igazolás. Nem állapítunk meg HRmax-ot életkorból, és nem kérünk maximális futást csak azért, hogy legyen szám.

### Állapotok

| Állapot | Feltétel | Megengedett tervezés |
|---|---|---|
| OBSERVING | hiányzó személyes keret vagy history | only familiar, user-confirmed routine; effort guidance; no auto progression |
| CALIBRATING | keret jóváhagyva, elegendő részadat, anchor nincs | familiar effort-led program, optional safe calibration |
| READY | jóváhagyott routine, hiteles aktuális history, megfelelő anchor az adott típushoz | személyre szabott program; guard és caps |
| REDUCED | fáradtsági jel vagy igazolt csökkenés | hold/lighter proposal, nincs emelés |
| RETURN | igazolt hosszabb kihagyás, vagy jelentős rutinváltozás | személyes return baseline, újrakalibráció; nincs ugrás régi csúcsra |
| REVIEW | aktív fájdalom, betegség, korlátozás vagy fontos konfliktus | figyelmeztetés, megfelelő szakemberi review, nincs terhelés-emelés |
| DATA_GAP | forrás megszakadt vagy history coverage romlott | last known megjelenítése + data label, nem új intenzitás |

Ezek nem kizárólagos fiziológiai diagnózisok; a profil stance és a recovery guard állapotok együtt élnek. Például READY pace anchor + LIMITED_DATA recovery nem enged automatikus erősítést.

## 4.2 Három tervezési mód

**Automatic:** a jóváhagyott elérhetőség és cap határain belül a scheduler választ edzésnapot/típust. Nem önállóan állít fel célt, nem hagyhatja figyelmen kívül a fix napokat. **Guided:** felhasználó megad preferált napokat, hetente kívánt, megszokott edzésidőt, fókuszokat, esetleges konkrét célt. Célverseny nem kötelező. **Manual:** a felhasználó szerkeszti az edzéseket; az Engine validál/figyelmeztet, javasolhat diffet; alapból auto-edit kikapcsolt, külön bekapcsolható. Bármely módnál az új terv első publikálása és a major változás explicit approve.

## 4.3 Egyidejű verseny és fejlődési célok

RACE: 5k, 10k, half-marathon, marathon, ultra, trail, OCR vagy custom; dátum opcionális, konkrét versenytávhoz dátum javasolt. DEVELOPMENT/MAINTENANCE: endurance, speed, aerobic capacity, threshold, running efficiency, long distance, hills, basic strength stb. Célsorrend user priority 1–5; azonos prioritás több cél esetén megengedett. TargetTimeS rögzíthető kontextusként, nincs feasibility label és nincs belőle automatikusan race pace, threshold vagy intervallumtempó. Nem kérdezünk „reális-e a célidőd”. Az Engine nem írja át a célt vagy dátumot. A konfliktus az idő/cap/scheduling közötti, nem prediktív ítélet.

### Stimulus vektor és célfedettség

Minden futótemplate rögzített, saját szerkeszthető **stimulus** vektorral rendelkezik [0,1] minőségi sávban. Ez preferencia-utility, nem előre jelzett adaptációs százalék. A különálló fejlesztési dimenziók például endurance, speed, aerobic, threshold, long distance, hills, efficiency. Egy easy run endurance/aerobic és efficiency célt is szolgálhat, de csak egyszer számolódik actual km/percek/loadként.

Minden aktív célon belüli fókuszsúlyok normalizáltak: `a_gf ≥ 0, sum_f a_gf = 1`. Cél súly: `w_g = priority_g / sum(priority_h)`. Ha több cél ugyanarra a fókuszra irányul, összevont súly normalizálódik, nem keletkezik új fiziológiai kapacitás. A felhasználó is választhat elsődleges fejlődési fókuszt (default kiemelt súly 2, egyéb kiválasztott 1, normalizálva); a célok súlyozott összevonása.

A tervben megvalósult utility:
```text
benefit(s,g) = sum(a_gf * stimulus(s,f) for f) * doseFactor(s)
doseFactor(s) = min(1, duration(s) / approvedReferenceDuration(type))
credit(g) = min(1, sum(benefit(s,g)) / max(targetUtility(g), eps))
goalUtility = sum(w_g * credit(g))
```
A referenceDuration és targetUtility a jóváhagyott ismerős rutinból / blokk céljából származik, nem egy univerzális edzésidő. Ha nincs ismert target, célfedettség információs; nem generál plusz loadot. A fizikai volumen és minden stressz-limit összevont marad. A utility saturálása megakadályozza, hogy sok azonos edzés mesterségesen nagy pontot kapjon. A Consistency kredit esetében egy logikai session egyszer kerül a nevezőbe; a goal coverage több célhoz kapcsolható külön, nem duplikált activity.

Szintetikus példa: marathon priority 5, OCR=3, strength=2. Normalizált .5/.3/.2. Ha két lehetséges program célfedettsége (0.8,0.5,0.8) vs (0.7,0.85,0.7), utility=0.71 ill. 0.745. A második csak akkor lehet jobb, ha **minden** hard constraintet teljesít, nem ront prioritási minimumot és nem növel dózist. Az objektív nem garantál adaptációt. Ha elsődleges versenyhez szükséges ismert key role ütközik, először annak megőrzése, aztán scalar utility.

### Benchmarkhoz kötött profil

Minden sportolt érték egy feature+protokoll. Külön Running Easy, threshold-work proxy, short interval, long-run endurance, hill/trail, race results, training consistency. Fókuszonként fejlődési állapot:
- ENDURANCE: hasonló effort mellett hosszabb, jól tolerált steady session / azonos távon alacsonyabb belső effort (nem több km önmagában).
- SPEED: összevethető adott résztávú gyors work vagy igazolt rövid versenyteljesítmény.
- AEROBIC_CAPACITY: easy anchor/steady efficiency proxy; nincs kitalált VO2max.
- THRESHOLD: azonos submax/work protocol, tartós work speed + feedback; nem laktátmérés.
- LONG_DISTANCE: összevethető tartós effort, hosszabb minta végi fenntarthatóság; körülmény, táv és HR valid.
- HILLS: hasonló emelkedő/terep és effort; nem pace összevetés síkkal.
- RUN_EFFICIENCY: sebesség/HR proxy kontrollált körülmények között; nem laborban mért running economy.
- STRENGTH: jelen kiadásban típus/időkeret/célhoz illeszkedés, nincs 1RM vagy izomerő-becslés.

Régi adatok: 7 nap akut, 28 nap friss trend, 90 nap routine/anchor jelölt, 12 hónap szezon és terhelhetőségi előzmény, all-time rekord és versenytörténet. All-time rekord nem automatikus új anchor. A modell confidence változója evidence quality, nem valószínűség vagy orvosi engedély.

# 5. Performance & Intensity Engine

## 5.1 Miért kell több anchor?

Nem létezik egyetlen „fitness pace”, amelyből megbízhatóan kiszámítható minden edzéstípus minden embernél. A talk test/RPE praktikus intenzitási támpont [R9]; az egyéni küszöb vagy Critical Speed becslés specifikus felmérési feltételeket igényel [R8]. A FORTH külön **empirical anchorokat** tart, nem értelmezi a becslést élettani laboreredményként.

| Anchor | Megengedett elsődleges evidencia | Fallback |
|---|---|---|
| easy/com conversational | megerősített összevethető easy futások | talk/effort-only |
| recovery | easy komfortos lassabb tartománya és regenerációs kontextus | könnyű, számszerű minimum nélkül |
| aerobic steady | azonos steady protocol és feedback, easy/steady futások | effort-only |
| long easy | azonos long protocol, táv/terep/effort és végi kontextus | long csak ismert rutinból, effort-only |
| tempo sustained | azonos, jól kontrollált submax tempo work, megfelelő feedback | nincs auto threshold pace |
| cruise interval | azonos work duration/length, rest, effort kontextus | csak familiar type user-anchor/effort |
| short/long interval | hossz- és pihenőspecifikus matched work szakaszok | nincs extrapoláció egyetlen sprintből |
| hill/trail | azonos route/gradient group, effort, time | effort/time prescription |
| race-specific practice | megerősített, aktuális hasonló work/race history; user-supplied anchor | effort, nincs célidőből kényszerített pace |
| CS (optional advanced) | külön alkalmakból kvalifikált fit | UNKNOWN, nincs automatikus célpace |

Fast end pace = kisebb s/km / nagyobb m/s. Belső értékek nem kerekítve. UI 5 sec/km vagy megfelelő felbontás, konzervatív lassabb oldali kerekítés; export round-trip teszt kötelező. HR tájékoztatás csak mért, megfelelő összevetési adatból; HRmax/LTHR user által igazolt, mérési móddal, külön. Nem gyártunk életkor-alapú zónát, százalékos képletet vagy határértéket egy csuklós átlag-HR-ből. HR rövid intervallumokon késik és zajos lehet; az intervallumtempó/effort és eredeti edzési cél elsőbbség.

## 5.2 Comparable sample extract

Egy feature group kulcsa: sport, activity subtype, protocol_version, work_duration_bucket, terrain/route_group, device_group, conditions, moving_vs_elapsed_definition. Szigorú minőségkapuk:
- EASY: explicit megerősített easy szándék, komfortos beszéd YES, összeegyeztethető opcionális CR10 2–4 (saját induló tartomány, nem klinikai zóna). „Sometimes/No” vagy szokatlan effort nem pozitív anchor sample. A talk test review nem ugyanazt a CR10 felosztást validálja, ez csak termékszintű konvenció.
- Main block, ha valóban azonosított; egyébként kizárjuk az első kb. 10 és utolsó kb. 5 percet, és legalább 15 perc összefüggő, érvényes steady blokk szükséges a HIGH stream protocolhoz. Ezek feature-filter határok, nem minimum edzésadag. Megbízható homogén whole-session summary külön protocol, nem keverhető streammel.
- Legalább 80% egyidejű valid time/distance/HR coverage, ha HR-összevetés. Idő/táv/HR mért és azonos definíció. Megállás, rossz GPS, extrém HR artifact kizárás; nincs leggyorsabb utólag kiválasztott szelet.
- A referencia work distance/time ±20%, hőmérséklet ±5°C ha hiteles, ugyanaz terep és route group vagy kontrollált hasonló kör, szokatlan szél/meleg flag elkülönít. Toleranciák konfigurálható adatminőségi heurisztikák.
- HR-ref: valid komfortos easy minták steady median HR. ±5 bpm kompatibilitási sáv; nem személyes előírt HR-zóna. Nem emeljük az anchor HR-t pusztán azért, hogy gyorsabb legyen.
- Drift jel: ha sebesség két félben közel azonos, de HR változik, nem feltételezünk automatikus fitneszromlást. Jel/zaj/környezet. Decoupling opcionális csak steady, elég jó HR stream és azonos terrain, nem automatikus „anaerobic threshold” becslés.
- Work anchor: explicit session szándék, work szakaszok pontos határai, azonos work hosszbucket/rest mód, kellő coverage, megfelelt nehézség és valid target-vs-actual. Kihagyott rep/stop, fatigue, új panasz vagy túlzott effort -> nem gyorsító evidence.
- HIGH: minden szükséges kapu teljesül; MEDIUM: részben teljesül, informatív, nem auto gyorsítás; LOW/UNKNOWN: nem hasonlítható. Visszajelzés hiánya nem feltételezett jó RPE; akár csak effort-indikáció marad. Történeti manuális megerősítés lehet provenance, de visszamenőleg nem kitalált méréssé válik.

Mutatók:
```text
v = valid_distance_m / valid_duration_s
pace_seconds_per_km = 1000/v
efficiency_proxy = v / median(HR) (only supported same protocol; not running economy)
split_drift_speed_hr = 100 * (1 - (v_second/hr_second)/(v_first/hr_first))
```
A drift csak akkor értelmezhető, ha mindkét fél megfelelő, hasonló terrain és effort, pozitív nevezők; egyetlen drift érték nem diagnózis.

## 5.3 Kalibráció, robusztus trend és confidence

Induló kalibráció (v1.0-ból megtartott szigorú compare gate):
```text
D = user local today
anchor_candidates = HIGH matched samples in D-21..D-1
daily_value = median(valid_samples_that_local_day)
if at least 3 distinct eligible days and span >= 7 days:
    anchor_candidate = median(daily_values)
else:
    state = CALIBRATING / effort-only or user-provided approved anchor
```
Work anchor esetén saját hosszbucket és work protocol; a 21 napnál ritkább key edzéseknél 42 napos megfigyelés engedélyezett, friss minta az utolsó 21 napban kötelező. Korábbi 21–90 napos mintát használhatja kezdeti kontextushoz, nem auto pace emeléshez. A v1 optional feedback max 30 nap kezdeti aktuális trendhez; régi feedback a történeti rekordban marad, nem friss recovery evidencia. Új calibration első anchor mindig REVIEW (vagy user megerősített kézi anchor). A measured pace és prescribed pace külön: a mérés nem amúgy is futandó cél.

Easy trend:
```text
W_prev = D-28 .. D-15 ; W_new = D-14 .. D-1
x_old, x_new = median per-day speeds in same feature group
n_old >= 3 AND n_new >= 3, each span >= 7 days
delta = median(x_new) / median(x_old) - 1
noise_floor = max(0.02, user_configured_feature_resolution,
                  calibrated_repeatability_if_available)
up_support = count(x_new_i >= median(x_old)*(1+noise_floor)) / n_new
down_support = count(x_new_i <= median(x_old)*(1-noise_floor)) / n_new
if delta >= noise_floor and up_support >= 2/3: CANDIDATE_UP
elif delta <= -noise_floor and down_support >= 2/3: CANDIDATE_DOWN
else: STABLE_OR_NOISY
```
Ha a noise_floor nem becsülhető, 2% saját conservative induló threshold; nem tudományos küszöb. Robust MAD/IQR informatív; nincs szórásból automatikus klinikai valószínűség. Legalább 7 nappal később azonos irány, ≥2 új distinct HIGH nap, egyező protocol, ellenirányú jel nélkül -> CONFIRMED. Az ismételt app open nem confirmation. Ha egy új akut rossz jel van, átmeneti könnyítés azonnal, tartós anchor leminősítése csak tartós jel alapján. Cooldown 14 nap a legutóbbi aktív módosítástól. Work anchors ritkábbak: 42 napos előre rögzített két 21 napos ablak; mindkét ablakban legalább 2 matched nap, teljesítési és RPE evidence; ismételt confirmation külön új work napokkal. Ha nincs elég, HOLD, nem kényszerít extra speed sessiont.

```ts
type Evidence = {
  featureKey: string; sampleDayCount: number; latestAt: string|null;
  coverage: number; quality: Quality; sampleIds: string[];
  trend: 'UP'|'DOWN'|'STABLE_OR_NOISY'|'INSUFFICIENT';
  status: 'OBSERVING'|'CANDIDATE'|'CONFIRMED'|'EXPIRED';
};
type PaceAnchor = {
  kind: string; speedMps: number|null; lowerSpeedMps: number|null;
  upperSpeedMps: number|null; protocolKey: string; provenance: 'MEASURED'|'USER_PROVIDED';
  approval: 'PROPOSED'|'ACTIVE'|'SUPERSEDED'; lastChangedAt: string|null;
  evidence: Evidence; configVersion: string; validThrough: string|null
};
```

CONFIRMED + recovery gate + cap + irány:
```text
v0 = active anchor
raw_correction = median(new) / v0 - 1
if abs(raw_correction) < noise_floor: HOLD
c = clamp(raw_correction, -0.02, +0.02)         # max javaslat egy stepben
candidate_v = v0*(1+c)
candidate_display = ceil((1000/candidate_v)/5)*5
```
Az AUTO gyorsítás külön szűkebb cap: max +1% az utolsó jóváhagyott preauthorized anchor/band alapjához viszonyítva, összesen legfeljebb +1% gördülő 14 napban, csak confirmed HIGH, no extra caution, friss evidence, easy/aerobic típusra, nincs volument/nehézséget emelő párhuzamos diff. Minden más gyorsító anchor (pl. tempo/interval, +1% fölött, band átlépés, új anchor) REVIEW. A könnyebb target band lefelé finomítás is auditált; tünet/restriction guard a terv módosításánál erősebb. Kisebb formulaeredmény nem kötelező cél. A központi approved band soha nem szélesedik önmagától auto lépések során. Magasabb confidence sem jelenti azt, hogy kötelező gyorsulni.

Szintetikus v0=2.50 m/s (6:40/km), medians old 2.50 és new 2.60, delta=+4%. Ha confirmed és szabály engedi, a max javaslat 2.55 m/s → 392.16 s/km → 6:35, REVIEW (2%>1%). Ha csak 1%-os, előzetesen engedélyezett megváltoztatás: 2.525 → 396.04 s/km, 5 sec lassabb kerekítés -> 6:40. A UI nem mutat hamis változást; belső disclosure megmarad, nincs „százalék-mánia”. Egyetlen 2.9 m/s outlier a medianra alig hat. Ha új medián csak 2.49, nincs változás.

## 5.4 Optional Critical Speed modell (fejlettebb, csak elég evidence)

A CS field test review [R8] szerint megfelelő tesztprotokollok megbízhatóbbak, nem elég szabadon extrapolálni bármely futásból. FORTH v2 modell opcionális; nincs automatikus all-out teszt előírás. Megfelelő, külön napokon, egyéni jóváhagyással rögzített, hasonló körülmények közötti valódi kellően nagy erőfeszítésű benchmarkok (legalább 3 eltérő időtartam, protokoll szerint, aktuális konfigurációban). Edzőileg validált protokoll nélkül `CS_UNAVAILABLE`. Nem használ unknown cadence/HR vagy a rövid GPS spurttal mért best effortot. A futóprofilból eltérő, külön szintű illesztés:

```text
model: d_i = CS * t_i + D_prime + residual_i
x = t_seconds, y = distance_m
CS = sum((t_i-mean(t))*(d_i-mean(d))) / sum((t_i-mean(t))^2)
D_prime = mean(d) - CS*mean(t)
RMSE = sqrt(mean((d_i - CS*t_i - D_prime)^2))
```
Érvényesség: CS>0, D_prime>0, sufficient duration spread, nincs sérült/eltérő protocol, holdout/leave-one-out relative CS variation és residual error a configban rögzített minőségi tolerancián belül, több eltérő valid minta. A config validity threshold csak validáció után kapcsolható éles recommendationra. A model score információs; nem levezetett maratoni pace és nem automatikus VO2max. Azonos dataset mint uncertainty, nem klinikai confidence interval. Olyan szimulált adatokon, ahol t=(180,360,720) s, d=(740,1280,2360) m, a lineáris illesztés CS=3 m/s, D'=200 m; ez algebrai példa, nem konkrét felmérési utasítás. Valós mérés szórása jelentős lehet. CS felhasználása: opcionális performance feature és workout reference corroboration; önálló authority helyett actual work anchor, gate és feedback együtt. A goal time feasibility becslésre nem használjuk.

## 5.5 Benchmark engine

Engedélyezett és READY sportoló számára, ha az adott fókuszhoz tartósan hiányzik megfelelő evidencia, a rendszer **javasolhat** nem szükségszerűen maximális, ismerős protokollú felmérést (pl. standard steady benchmark). Nem külön plusz hard session: helyettesít egy már jóváhagyott megfelelő szerepű edzést, hogy a load ne növekedjék. Benchmark új vagy hard program REVIEW. Típusválasztás az edzéscél és history alapján, indoor nem. Benchmark no auto if pain, illness, insufficient recovery, vagy user disable. Cooldown első iterációban >=28 nap és új evidence demand; nem naptári kötelező teszt, nem a célidő elérhetőségének vizsgáztatása.

# 6. Training Load & Recovery Engine

## 6.1 Többdimenziós terhelés (egy szám helyett)

Az edzésterhelés mérhető külső dózisa és az egyén belső reakciója külön. A session-RPE módszer több sportban használható praktikus jelző [R10]; a szubjektív visszajelzés hozzáadott értékű [R11]. A FORTH load vektor nem azt állítja, hogy az ín, az izom és a keringés terhelése pontosan numerikusan mérhető egy órával.

```ts
type LoadVector = {
  sportMinutes: Record<Sport,number|null>; runDistanceM: number|null;
  impactMinutes: number|null; easyRunMinutes: number|null;
  moderateWorkMinutes: number|null; highWorkMinutes: number|null;
  unknownRunMinutes: number|null; hardDay: boolean|null; longDay: boolean|null;
  lowerStrengthMinutes: number|null; upperStrengthMinutes: number|null;
  climbM: number|null; internalSRPE_AU: number|null; coverage: number;
  tags: ('CARDIO'|'LOWER_LIMB'|'IMPACT'|'UPPER_LIMB'|'TRUNK'|
         'LOWER_STRENGTH'|'UPPER_STRENGTH'|'MOBILITY'|'LONG_DUR'|'UNKNOWN')[];
};
```

```text
actual_sRPE_i = actual_session_duration_min_i * reported_session_CR10_i
known_load_day = sum(actual_sRPE_i for valid distinct actual)
known_load_7d = sum(known_load_day in rolling 7 local days)
coverage_sRPE = valid_actual_sRPE_sessions / unique actual sessions
planned_sRPE_est = duration_expected_min * planned_effort_reference
```
CR10 (0–10) felhasználó opcionális teljes edzésérzet; 0 érték csak explicit report, nem missing. A UI öt gyors gombja külön `difficulty_vs_plan` kvalitatív választ rögzít, vagy a felhasználó explicit 0–10 CR10 skálát adhat meg. Az öt fokozatot NEM konvertáljuk önkényesen 0–10-re, nincs plan RPE-ből actual RPE. Planned és actual soha nem adódik kétszer, egy adott logikai session tényleges rekordja átveszi a plan helyét. ≥80% valid sRPE coverage + igazolt aktivitásfedettség kell teljes load summary jelzéshez, különben Known only. Nincs session -> csak akkor 0, ha pihenő megerősítve. RPE skálaváltás külön protocol.

Szintetikus: 45 perc futás RPE 3 = 135 AU; 35 perc erőnlét RPE 5 = 175 AU. Known total 310 AU. Nem jelenti, hogy 35 perc súlyzó 175/135-ször annyi alsótest-terhelés, mint a futás. A tagok és sportpercek ezt külön kezelik. Planned 60 perc könnyű futás és a valós 50 perc futás nem 110 perc. Egyetlen magas AU nem sérülés-valószínűség.

## 6.2 Intenzitáseloszlás: work és egész edzés nem azonos

Szakirodalom szerint a pyramidal/polarized modellek használhatók; a 2025-ös egyéni adatokon alapuló network meta-analysis nem mutatott univerzálisan egyetlen jobb eloszlást, a felkészültségi szint számít [R5–R6]. Ezért:
- Elsőként low-intensity dominant/pyramidal jellegű személyes stratégia, indokolható későbbi blokk-specifikus változatok. Nem univerzális 80/20 és nem célzott hard perc kötelező teljesítése.
- L/M/H/U: low, moderate, high, unknown tényleges szakaszidők. Tervben workout AST intended effort class; valódi HR-zóna csak igazolt egyéni zónák és valid stream alapján, külön method tag. A kettő nem helyettesíti egymást.
- `fraction_low = low_s / classified_run_s`; `coverage = classified_run_s / total_run_s`. Unknown nem kerül a nevezőből észrevétlenül el; coverage látható, alacsony coverage esetén nincs erős eloszlásítélet.
- Egy easy long run lehet LOW metabolikus intent, de LONG_DUR/LOWER_LIMB/IMPACT stressz. A hard-day cap és long dose cap külön. A korábbi v1 longa hard guardként viselkedett; v2 konzervatív ütemezésben a nagy long (=high musculoskeletal demand) **demanding day**, nem feltétlenül high intensity perc. Néptánc nem reserved hard alapból.

## 6.3 Edzés-stressz és sportok együtt

| Tevékenység | Tagok | Scheduling |
|---|---|---|
| Easy/recovery run | cardio, impact, lower | megfelelő előzmény, védelem előző dance nap |
| Tempo/interval/race | demanding, cardio, impact, lower | jóváhagyott key role, pihenési szabály |
| Long steady | long_dur, impact, lower | egyedül is demanding lehet, táv/idő cap |
| Trail/hills | impact/lower/climb, terrain | terepspecifikus összevetés, nem sík pace |
| Strength upper | upper, trunk | easy run mellé lehet, ha cap/availability |
| Strength lower/full | lower_strength, lower | demanding ha user/known routine szerint nehéz; unknown óvatosság |
| Indoor bike | cardio/lower | low-impact alternatíva, csak jóváhagyott ismerős rutin; hard bike hard load |
| Pool swim | cardio/upper | nehéz swim és felsőtest együtt review |
| Hike | lower/impact/climb | long/demanding a tényleges ismert típus szerint |
| Mobility/walk | light movement | nem kötelező rest-day workout; mért aktivitás külön |
| Folk dance | calendar reservation; no obligatory feedback | előző local date no-run; nincs automatikus AU/hard flag |

Aerobic+strength összehangolás szakirodalma szerint az időzítés a kívánt adaptációt is befolyásolhatja [R13]. FORTH alap: a running key session prioritását óvja; heavy lower + tempo/interval/long nem egy napon, két demanding nap nem egymás mellett induláskor. Easy run + upper/core lehetséges csak a beállított napi idő és heti keret alapján. Két külön edzés időablakával default ≥3 óra preferált ha együtt tervezett, nem univerzális orvosi szabály; ha nincs megadható idő, AM/PM javaslat vagy conflict. Nincs két demanding főedzés per day, max két főedzés/day, max egy tervezett run/day első kiadásban. Eltérő felhasználói manual session valós loadként megmarad és újravalidál.

Néptánc: `D_dance = expand recurrence + exceptions + oneOffs`; `no_run_dates = {d-1 | d∈D_dance}`. Hétfői tánc → vasárnap no-run, szombat → péntek. Két egymást követő táncnap (szombat/vasárnap) → péntek és szombat no-run (második esemény előző napja). Ha egy szombati tánc lemondásra kerül, csak annak pénteki tiltása szűnik, ha más esemény nem tartja fenn. Nincs default d+1 védelem, nincs RPE vagy időtartam kérdés. Táncnap naptári elérhetősége külön, duration ismeretlen esetben user által jóváhagyott szabad slotok alapján. Nem automatikus teljes rest day; nem fiktív mért load. Ha egy tényleges tánc külön sportaktivitásként bekerül, valós mért idő megmarad, tényleges RPE ha amúgy megvan, de nem kényszerítünk tánc-feedbacket.

## 6.4 Load cap: gyakoriság, gördülő volumen és egyes edzések

A heti „10% rule” önmagában nem igazolt univerzális biztonsági szabály [R7]. Egy 2025-ös, 5205 futós megfigyeléses kohorsz a megelőző 30 nap leghosszabb futásához képest nagy egy-alkalmas távugrásnál talált összefüggést túlterheléses sérülésekkel; heti aránynál nem talált hasonló kapcsolatot [R15]. Ez nem kauzális biztonsági küszöb és nem egyéni kockázati predikció. A FORTH több, saját konzervatív termékhatárt kombinál.

Minden mennyiségre (outdoor run distance, run minutes, all sport minutes, impact minutes, moderate/high running work minutes, strength minutes, sport frequency) külön approved cap és history. Utolsó 4 teljes ISO-hétből legalább 3 alkalmas és friss, `B_m=median(eligible weekly metrics)`, `L_m=last valid full non-deload week`, `U_m=user cap`. Ismert szünet/csökkenés esetén az aktuális alacsonyabb dózis az irányadó, nem L_m automatikus visszaállítása.

```text
stable_cap_m = floor(min(B_m, L_m, U_m))
proposal_cap_m = floor(min(1.05*B_m, 1.05*L_m, U_m))
rolling_m(d) = sum(actual_m for completed on d-6..d)
             + sum(planned_upper_m for not-yet-done on d-6..d)
feasible only if rolling_m(d) <= effective_cap_m(d) for every affected d
```

- +5% kizárólag saját induló proposal cap, NEM kötelező vagy bizonyított biztonságos emelkedés. Minden volume/frequency/long/high-work increase REVIEW. Stabil terv target alatta maradhat. Ismeretlen mért DOSE nem szabad kapacitás.
- `planned_upper_m`: determinisztikus vagy tartomány felső/konzervatív becsült érték. Ha pace/effort-only sessionre táv/idő kapcsolata nem megbízható, időalapú cap és ismert személyes távkorlát szükséges; nem ígérünk hamis maximumtávot. Edzés instrukció bármely max time/distance teljesülésekor leállítás az adott approved envelope-ban. Egyetlen táv-alapú session timeframe és time-alapú session distance estimate külön min/max.
- Long session: azonos sportból legalább 3 megfelelő, jól tolerált minta + user approved max és utolsó 30 nap valid leghosszabb *ismerős* run (nem outlier/race-jump). Guard candidate (konzervatív induló termékparaméter) `distance_upper <= min(approved_long_max, 1.05 * recent_longest_eligible)`, új max és minden long extension REVIEW; nincs automatikus növelés, ha nincs megbízható 30 nap. Unfamiliarly long race event nem sima training dose.
- Frequency, hard day és high-work dose külön; `max_demanding_days = min(2,user_limit, floor(median eligible historical days), latest qualified week)`. Ha history nem igazolja, nincs új demanding role automatikusan. Két demanding egymás melletti nap tiltás default. 7 gördülő napban legalább egy teljes edzésmentes, nem igazoltan megterhelő programmal bíró nap; rest day nem kényszeredzés. Ha a life calendar konfliktusos, kevés program + conflict, nem kompenzál.
- Egyszerre egy emelő tengely: volume OR intensity OR frequency OR long-session dose OR hard-work minutes. Nincs pace gyorsítás és dose emelés ugyanabban decisionben/active 14 napos escalation window-ban. Igazolt túllépett actual cap: blokkol új további terhelést érintett ablakban; a múltat nem módosítja. A cap nem kezelhető célszámként.
- Tervezett deload/taper nem fitnessromlás, nem segítünk visszapótolni. Előre jóváhagyott terhelési burkolatban visszatérés a korábban stabil normál hétre csak friss audit, aktív restriction hiánya és az erre vonatkozó külön approval mellett. Valódi kihagyás/szünet más: RETURN state.
- Auto könnyítésnél a jövőbeni cap változatlan maradhat, de szabály nem „felszabadítja” a csökkentett adagot pótlásra. Új auto módosítás után full rolling recheck. A null baseline, ismeretlen, vagy history-hiány no auto increase.

Szintetikus: eligible sport minutes (180,200,190,210) -> median 195; L=210; stable cap=195 min, proposal cap=floor(204.75)=204. Ezzel párhuzamos run-distance cap pl. 26 km, impact cap és key-work cap külön. Már 120 perc actual az ablakban -> stable max 75 további (nem cél). Ha utóbbi 30 nap valid hosszú maximum 10 km, automatikus új 12 km LONG nincs, és REVIEW cap-pel sem mehet 10.5 km fölé a példában. A számsor csak teszt fixture.

## 6.5 RecoveryGuard – állapotgép, nem readiness garancia

A motor a következő aszimmetrikus logikát követi: figyelmeztető jelek gyorsan csökkenthetik a vállalt terhelést; jobb recovery pont nem önmagában indok a növelésre.

- **RHR**: megelőző 28 lezárt nap ≥14 ugyanazon móddal mérhető nap, median b, MAD. Caution flag: friss érték > b+max(5 bpm,2.5*MAD); 2 jel utolsó 3 napból review. Ez egyedi termék-rule, nem diagnosztikai threshold; mérési anomália külön DATA_REVIEW.
- **Sleep**: jóváhagyott megfelelő user sleep target, legalább 2 éj elmaradása ≥60 perccel az utolsó 3 lezárt éjből vagy egy feltűnően rossz friss self-report -> caution. Sleep score és duration azonos evidence cluster, nem két független jel. Target absent -> csak saját baseline kontextus.
- **Self-report**: optional usual/tired/very fatigued/pain/discomfort/illness. Pozitív önjelzés nem oldja fel a negatívot; az aktuális fájdalom/betegség/restriction STOP/REVIEW.
- **HRV / device recovery**: valóban elérhető azonos mérési módszer és timestamp mellett informatív. Ismeretlen HRV nem rossz recovery. Készülék recovery_remaining nem FORTH fiziológiai garancia.
- **Load**: jól lefedett actual trailing 7d sRPE >1.10 × 4 jól lefedett hét medianja review flag (termék-jelző; nem ACWR injury threshold). Egy-alkalmas distance cap, high-day clustering, ismeretlen stressz külön.
- **Weather/terrain**: user unusual heat/wind/hill/rough conditions -> effort-first, no pace increase; ha aktuális körülményei nem biztonságosak, pihenés/átütemezés. Nincs automatikus heat-training preskripció.

```text
if active restriction OR new/worsening pain/illness:
    STOP_REVIEW (pause demanding suggestions, explicit professional review where appropriate)
elif recent adverse signals OR load conflict:
    CAUTION (no increase, lighter/hold/move proposal)
elif insufficient coverage OR fewer than 2 independent current signal clusters in 48h:
    LIMITED_DATA (no escalation, established conservative routine)
else:
    NO_EXTRA_CAUTION (absence of detected adverse signal, NOT clearance)
```

Súlyos/aggasztó tünet (pl. edzés közben mellkasi fájdalom, ájulás, súlyos légszomj) esetén stop és sürgős segítség javaslat, nincs edzésoptimalizálás. Nem számolunk „sérülési esély 12%” vagy „biztosan 92% recovered”. Bővebb orvosi logika nem a FORTH feladata. Tartós restriction csak explicit felülvizsgálattal oldható fel; a második jó HRV nem release.

Dashboard: mért Device recovery time külön forrás. Fallback „Next feasible demanding day” naptár-becslés: legkorábbi constraint-compatible dátum; nem óra-precíz fiziológiai helyreállás. STOP/limited data -> review/unknown. No extra caution nem kötelez hard edzésre.

# 7. Periodization Engine – hosszú táv és gördülő tervek

## 7.1 Két eltérő pontosságú horizont

```text
Macrocycle (strategy): goal windows -> mesocycle blocks -> week role targets
Microcycle (operational): approved rolling 14–28 days -> exact workouts -> update
```

A célversenyig tartó teljes idővonal jelenjen meg előre (pl. 11 vagy 16 hét, de nem fix időtartam). A távoli hetek forecast: tervezett szerepek/volume range, nincs előre kitalált edzettség, nem konkrét kötelező 20 km. A felhasználónak 14–28 nap konkrét session; következő 7 nap előnyben. Minden távoli blokk újramaterializálódik actual/guard alapján. No race end date -> rolling development blocks; nincs mesterséges „verseny” vagy dátum.

| Phase | Szándék | Engedélyezett szerepek (nem kötelező) |
|---|---|---|
| CALIBRATION | hiteles routine és profil | familiar easy, rest, ismert cross-training |
| BASE | aerob rendszer és ismert volumen stabilizálása | easy, steady, easy long, ismert strides |
| BUILD | specifikus fejlesztési fókusz | easy + approved quality role + familiar long |
| SPECIFIC | meglévő eseményspecifikus munka | race-practice segments, appropriate terrain, easy |
| PEAK | korábban felépített terhelésen belüli csúcsblokk | familiar key session, nem kötelező volume spike |
| DELOAD | terhelés csökkentése, visszajelzés | csökkentett ismert edzés, opcionális rest |
| TAPER | verseny előtti leépítés | csökkentett idő/dózis; megtartott familiar effort touch ahol megfelelő |
| RACE | felhasználó által rögzített esemény | naptári race marker, exact details user input |
| RECOVERY | verseny/szünet utáni óvatos átmenet | rest, familiar easy only if appropriate |
| RETURN | megszakadt routine újbóli megállapítása | recalibration, nincs kényszerített pótlás |
| MAINTENANCE | verseny nélküli folyamatos rutin | stabil, változatos megfelelő edzések |

A taper meta-analysis kedvező teljesítményhatást talált megfelelő terheléscsökkentésben, gyakran 41–60%-os volume-csökkentés és rövid ideig tartó taper mellett a vizsgált endurance sportolóknál [R7a]. Ez nem univerzális egyéni prescription. A FORTH az egyéni verseny/felkészültség, history és friss jól tolerált baseline szerint méretez, nincs a taper előtt kötelező túlterhelés, nincs célidőből visszaszámított szigorú volumen.

## 7.2 Blokk-szerkesztés

A phase graph irányított, de újratervezhető: CALIBRATION → BASE → BUILD → SPECIFIC → PEAK(optional) → TAPER → RACE → RECOVERY; bármely programból DELOAD/RETURN/REVIEW; Guided esetén BASE/BUILD/DELOAD/MAINTENANCE ciklus. A csúcsterhelés csak korábban fokozatosan jóváhagyott aktuális cap-pel érhető el. Rövid hátralévő időnél nem zsúfoljuk be a kihagyott szakaszokat. Az esemény dátuma megmarad. A "no safe feasible schedule" ütemezési konfliktus, nem állítás a sportoló célidejének esélyéről.

Makro terv generálása:
1. Rendezés eseménydátum, prioritás, user tie-break; minden aktív goal a közös timeline-on.
2. Phase length candidates a coach-review'd template bankból a remaining weeks és az aktuális profil szerint (2–6 hét mesocycle mint tervezési felbontás; a taper és recovery egyéni rövidebb/hosszabb token). Ha a jelölt nem fér el, csökkentett program vagy semleges maintenance/return + review; nincs automatikus extra terhelés.
3. Elsődleges dátumhoz visszafelé helyezünk taper/recovery markereket; több eseménynél overlapping windows merge. egymáshoz közeli versenyek esetén a fő eseményre jutó prioritás, a másik naptári esemény nem törölhető. Event conflict UI: „Two events share a constrained training window; select which to prioritize” – nincs „nem tudod lefutni 4 óra alatt”.
4. Blokkokhoz `focusWeights, roleBudget, referenceVolumeRange, allowedTemplateTags, recoveryPriority, milestoneDate`. Nem írja elő, hogy minden héten gyorsulni kell.
5. User confirm macro intent és cap envelope. Gördülő detailed plan a jelenlegi constraint, anchor és actual alapján; távolabbi forecast újraalakulhat jóváhagyás nélkül, amíg nem committed session/major target change. Látható forecast flag; a közeljövő külön revízió.

### Hét szerepének felépítése

A motor nem tölt ki 7 napot, hanem rendelkezésre álló megfelelő futási alkalmakra szerepeket képez. `rolePlan = familiarRoutineRoles × goal_focus × phase` korlátokkal. Ha heti 3 outdoor futás jóváhagyott, történeti easy + key + long szerepe lehet; de csak akkor key és long, ha külön-külön jogosult és együtt is belefér. Ha 2 megszokott futás és nincs quality history, két easy/familiar szerep, nem kényszerített speed. Ha 4–5 megszokott, több easy, nem arányosan több hard. Distances és work/rest egyedi cap-en belül.

Volume target stratégia:
```text
reference = min(approved stable envelope, eligible recent routine)
phase_multiplier = configured, user-authorized ratio <=1 for stable/reduced
raw_target = reference * phase_multiplier
target = min(raw_target, active_cap, available_time_to_dose_cap)
if increase is justified and approved: activate new envelope separately
```
Deload candidate ratio például 0.65–0.90 közötti template search az egyéni biztos baseline-hoz képest; taperhez külön, korábbi taper-tapasztalatból vagy coach-reviewed event template-ből választott csökkentett tartomány (kezdeti keresési tartomány például 0.40–0.90, kizárólag jóváhagyott tervben). Egyik sem automatikus egyéni edzésajánlás, és nem állítjuk, hogy ezen belül bármely arány optimális minden futónál. A recovery guard bármikor tovább csökkentheti. A long és demanding work budget előbb, úgy hogy low-intensity dominant terv maradjon, actual/user-approved caps mellett. Remaining easy candidate és rest. A volume cap nem target; extra deficit nem generál plusz futást.

### Periodization visszacsatolás

Minden lezárt hét után compare plan role, actual completion, well-tolerated status és unknown coverage.
- Evidenced consistent + guard + friss appropriate data → candidate progression (review).
- Túl nehéz / csökkenő work performance + explicit fatigue → lighter/hold, review ha blokk változik.
- Tudatos deload/family absence → nincs „lost fitness” automatikusan.
- Több teljes goal progress „Maintained” – nem kényszerít emelést.
- A 3–4 lezárt, összevethető hét stabil jelzéséből plateau lehet, de csak informatív, no automatic hard session.
- Taper alatt pace- és volume-emelés tiltott az egyszerű belső policy szerint, kivétel jelentős újratervezés explicit reviewval és capen belül.

# 8. Workout Generation Engine

## 8.1 Workout mint strukturált program (AST)

A FORTH első osztályú workout objektumot tárol, nem pusztán leírást. A templating system biztosítja, hogy a naptár, grafikon, szöveges instrukció, elemzés és export ugyanazt a struktúrát olvassa. A Runna képernyőképen szereplő funkcionalitás (warm-up, repeat, pihenő, cool-down, outdoor pace) így saját FORTH-modellben leképezhető.

```ts
type End =
  | { by:'DISTANCE'; meters:number; maxSeconds:number|null }
  | { by:'TIME'; seconds:number; maxMeters:number|null }
  | { by:'OPEN'; maxSeconds:number; maxMeters:number|null };  // only bounded optional effort

type Intensity =
  | { kind:'EFFORT'; low:boolean; instructionKey:string; intended:'LOW'|'MODERATE'|'HIGH'|'UNKNOWN' }
  | { kind:'PACE_RANGE'; minSpeedMps:number; maxSpeedMps:number; anchorId:string;
      fallbackEffort:'LOW'|'MODERATE'|'HIGH'; source:'CALIBRATED'|'USER_APPROVED' }
  | { kind:'OBSERVED_HR_RANGE'; minBpm:number; maxBpm:number; provenanceId:string;
      fallbackEffort:'LOW'|'MODERATE'|'HIGH' };
type Step =
  | { kind:'SEGMENT'; id:string; role:'WARMUP'|'WORK'|'RECOVERY'|'COOLDOWN'|'WALK'|'EASY';
      end:End; intensity:Intensity; notesKey:string|null; optional:boolean }
  | { kind:'REPEAT'; id:string; count:number; children:Step[]; omitFinalRecovery:boolean };
type Workout = {
  id:string; templateId:string; templateVersion:string; sport:'RUN_OUTDOOR';
  role:'EASY'|'RECOVERY'|'LONG'|'TEMPO'|'INTERVAL'|'STRIDES'|'HILLS'|'TRAIL'|
       'FARTLEK'|'PROGRESSION'|'BENCHMARK'|'RACE_PRACTICE';
  steps:Step[]; durationRangeS:[number,number]|null; distanceRangeM:[number,number]|null;
  maxSessionS:number; maxSessionM:number; targetLowWorkS:number|null;
  targetModerateWorkS:number|null; targetHighWorkS:number|null;
  stimulus:Record<string,number>; tags:string[]; anchorSnapshotIds:string[];
  loadEstimate:LoadVector; purposeKey:string; confidence:Quality; reasonCodes:string[];
};
```

MaxSessionS/MaxSessionM a jóváhagyott keretből és workout candidate duration/distance upper-boundból jön; a felhasználó elérve bármelyik határt biztonságosan levezet, nem „kényszerül” rep teljesítésére. A plan validation figyelembe veszi a levezetést is a keretben; ha a fő rész és a levezetés nem férnek el, candidate rejected vagy minta rövidítve. A `repeat.count` egész, 1..12 default technikai limit; max nested depth 2; flatten maximum 60 segment (véd a rosszul formázott exporttól, nem edzésadag-limit). Kizárólag pozitív hossz/idő, nincs végtelen open block, pace finite ordered, max cap positive.
A repeat `omitFinalRecovery` explicit: ha true és az utolsó gyermek recovery, csak az utolsó ciklusból hagyja el, más esetben validation error. Walk/rest pihenő mértékét meg kell határozni; nem számít high-work percnek. Az opcionális cool-down walking részt külön load és duration becslés kezeli, FLATTEN egyszer.

### Dózis-kalkulátor

```text
flatten(steps) = all segment instances with stable path ids
for segment:
  fixed distance, valid speed band [lo,hi]:
      duration_lo = distance / hi ; duration_hi = distance / lo
  fixed duration, valid speed band:
      distance_lo = duration * lo ; distance_hi = duration * hi
  effort-only:
      use approved comparable historical envelope if available
      else unknown estimated counterpart; explicit session time/distance caps both
  apply segment max time/distance and approved session envelope;
  count walking/rest separately, unknown pace not forced
total_lo, total_hi sum known segment intervals, else null estimate
```
Külön `moving_running_distance` vs total recorded distance incl walk and `elapsed_session_duration`. A tervezett upper distance a running + esetleges impact járulék megfelelő canonical metric; a naptárban plain km és becsült teljes idő külön jelölve. Mixed time-distance programnál a max bound konzervatívan validálható; a szöveges leírás nem számol hamisan teljes távot. Export adapter egyezteti, hogy az adott cél hard cap és optional step támogatott-e; ha nem, local-only vagy explicit simplified representation, nem észrevétlen kiesés.

## 8.2 Sablonkönyvtár – nem fix edzésterv

Template:
```ts
type Template = {
  id:string; version:string; allowedPhases:string[]; requiredHistoryGroup:string|null;
  targetFocus:string[]; requiredAnchors:string[]; allowsEffortFallback:boolean;
  impactClass:'LOW'|'NORMAL'|'DEMANDING'; role:string;
  parameterDomains: {name:string; kind:'COUNT'|'SECONDS'|'METERS'|'ANCHOR_RANGE';
    grid:number[]|null; maxComparedToHistory:number|null}[];
  buildAst(parameters:Record<string,unknown>):Step[];
  prerequisites:string[]; tags:string[];
};
```
A parameterDomains nem országosan ajánlott dózis. A non-empty jelöltrács a user-confirmed, jól tolerált azonos template history duration/distance/reps/rest ratios-ból képződik. Új template vagy nagyobb dózis explicit review. Ismert dózis csökkentésére általános scaling candidate (0.75,0.90,1.00 × reference) használható; 0.75 csak jelölt, nem minden felhasználóhoz szükséges. Csak olyan jelölt jut tovább, amelynek minden szakasza és session envelope értelmezhető. A nagyobb cap jóváhagyás után egyetlen emelő tengelyről külön jelölt. Min workouts (warm-up, cool-down) az írott coach-reviewed template-ben, nem automatikusan levágva csak hogy beleférjen.

| ID prefix / típus | Paraméterek és felépítés | Gate / külön load |
|---|---|---|
| EASY.TIME / EASY.DIST | familiar duration vagy táv; effort, steady main | basic routine, easy anchor optional |
| REC.EASY | meglévő könnyebb, rövidebb easy variáció | no lower HR requirement, rest valid alternative |
| EASY.STRIDES | könnyű futás + rövid ismert acceleration blokkok + teljes könnyű recovery | csak familiar strides, nincs max sprint, load tag külön |
| LONG.EASY | idő vagy táv, talk guided, familiar longer block | long eligibility és single-session cap |
| LONG.PROG | easy main, ismert enyhén erősödő végszakasz | long + approved work evidence; demanding |
| LONG.RACE | könnyű hosszú futás, jóváhagyott race-practice szakasz | race-specific history; user goal pace nem anchor |
| TEMPO.CONT | warm → valid sustained work → cool | sustained anchor/effort history, approved key |
| TEMPO.CRUISE | warm → n × familiar submax work + recovery → cool | work/recovery protocol match |
| TEMPO.OU | váltakozó két, előzetesen kalibrált intenzitás | work type history; nincs arbitrary ±pace |
| INTERVAL.SHORT | warm → n × familiar short work + recovery → cool | short anchor by duration, demanding |
| INTERVAL.LONG | ugyanaz hosszabb work group | separate bucket, demanding |
| INTERVAL.PYRAMID | jóváhagyott, familiar short-to-long-to-short sequence | total high-work dose és rest ratios cap |
| FARTLEK.TIME / DIST | váltakozó ismerős effort block | target effort, optional pace |
| HILL.REPEATS | familiar uphill time/terrain, recovery down carefully | hill history, ascent cap; no flat pace |
| PROGRESSION | easy majd korábban jól tolerált steady effort | work cap, no uncalibrated sprint |
| TRAIL.STEADY | familiar terrain/time/elevation | terrain separate, no GAP addiction |
| BENCHMARK.STEADY | összevethető, jóváhagyott easy/work protocol | benchmark consent + readiness, replaces role |
| RACE.PRACTICE | ismert eseményspecifikus részek, fueling reminders általános | goal+history, no target time pressure |

Nincsen egyenlő dózisú „bármely sablon felcserélhető” feltevés. INTERVAL.PYRAMID vs interval.400 ugyanaz a high-work time sem azonos effort, recovery és biomechanical stressz. Candidate score and constraints vet mind. A catalogot forrás alapján áttekintő sport-szakember validálja a gyakorlatban; jelenleg sem a rep-grid, sem a személyes adag nincs élesítve.

## 8.3 Candidate instantiation

```text
generate(role, profile, cycle, history, anchors, guard):
  templates = compatible(role, phase, allowedTypes, !blockedTypes)
  for template in stable sorted templates:
    check history group, entry eligibility, guard, required evidence
    use personal familiar reference (validated comparable session or approved routine)
    grid = bounded combinations of approved parameter values
    for params in deterministic order:
       ast = buildAst(params)
       compile/flatten, validate typed values
       evaluate duration/distance ranges and distinct work dose
       evaluate load tags, reference overlap, user time/budget
       if no anchor -> only valid effort fallback; reject unsupported numeric target
       if valid -> compute template utility + cost + novelty
  remove dominated candidates with identical tags/role and lower/equal utility, higher/equal dose
  retain e.g. 6–12 best per role/day with diversity by template family
  return candidates + reasons or NO_CANDIDATE
```
A paraméterek konkrét edzésen belül jól láthatók és szerkeszthetők approved envelope-on belül. Novelties: két-három átfedő utóbbi template penalty saját, kicsi súly; periodikus ismételt benchmark/representative template magasabb comparison utility; változatosság soha nem felülírja a training role-t vagy már ismert dózist. Hard template tiltása után nem generál helyettesítő hard típust csak mert „ki kell tölteni”.

### 8.4 Szemléltető workout AST / render

Ez a példa a képben szereplő váltakozó tempó *strukturális jellegét* illusztrálja, teljesen szintetikus tempókkal, nem jelenlegi felhasználói edzés. A számok formátumteszt, nem egy előírt személyes program.

```json
{
  "templateId": "TEMPO.OU",
  "templateVersion": "2.0.0",
  "maxSessionM": 6200,
  "maxSessionS": 3010,
  "steps": [
    {"kind":"SEGMENT","id":"w","role":"WARMUP","end":{"by":"DISTANCE","meters":1000,"maxSeconds":600},
     "intensity":{"kind":"EFFORT","low":true,"intended":"LOW","instructionKey":"EASY_TALK"},"notesKey":null,"optional":false},
    {"kind":"REPEAT","id":"r","count":2,"omitFinalRecovery":true,"children":[
      {"kind":"SEGMENT","id":"a","role":"WORK","end":{"by":"DISTANCE","meters":1000,"maxSeconds":480},
       "intensity":{"kind":"PACE_RANGE","minSpeedMps":2.60,"maxSpeedMps":2.70,"anchorId":"fixture-tempo-a","fallbackEffort":"MODERATE","source":"USER_APPROVED"},"notesKey":null,"optional":false},
      {"kind":"SEGMENT","id":"b","role":"WORK","end":{"by":"DISTANCE","meters":1000,"maxSeconds":480},
       "intensity":{"kind":"PACE_RANGE","minSpeedMps":2.72,"maxSpeedMps":2.80,"anchorId":"fixture-tempo-b","fallbackEffort":"MODERATE","source":"USER_APPROVED"},"notesKey":null,"optional":false},
      {"kind":"SEGMENT","id":"p","role":"RECOVERY","end":{"by":"TIME","seconds":90,"maxMeters":200},
       "intensity":{"kind":"EFFORT","low":true,"intended":"LOW","instructionKey":"WALK_RECOVERY"},"notesKey":null,"optional":false}
    ]},
    {"kind":"SEGMENT","id":"c","role":"COOLDOWN","end":{"by":"DISTANCE","meters":500,"maxSeconds":400},
     "intensity":{"kind":"EFFORT","low":true,"intended":"LOW","instructionKey":"COOL_EASY"},"notesKey":null,"optional":false}
  ]
}
```
Flatten: warm 1 km, A1/B1, walk ≤90 s, A2/B2, cooldown 0.5 km. Fixed running distance 5.5 km, 0–0.2 km recovery upper; exact actual total unknown; no incorrect 5.5 km including walk. Fixed pace work A range 1000/2.70..1000/2.60 seconds (~6:10–6:25/km), B ~5:57–6:08/km before display rounding; bounds store SI; pace UI conservatively rounds fast and slow edges upward (never prescribe faster than supported upper; display label "approximate"). Numeric target range is only after valid anchor confirmation. Example total upper caps: distance up to 5700m; duration cap 600+4×480+90+400=3010s, compatible with this illustrative envelope. This fixture is structurally valid, but only a real, approved athlete reference/guard would allow publishing. A separate negative test changes maxSessionS to 3000; the compiler must reject the incompatible additive upper bound or regenerate a validated shorter AST. It may not silently trim cooldown.

View model: title, goal tags, planned duration range, distance range, step bars proportionate to distance/time (mixed -> estimated duration marked), pace or effort label, repeat count, actual linked activity and post-workout analyze. Original dashboard design retains FORTH visual style; no proprietary interface replica.

# 9. Multi-goal Constraint Scheduler

## 9.1 Inputs, decisions and precedence

Inputs: immutable history, active revision, approved macro/bloc envelopes, day availability, no-run dates, user pins, eligible candidates, load/recovery guard, type list, fixed life events, timezone. Decision variables choose candidate+day+slot/role or UNSCHEDULED.

```text
x[d,k,c] ∈ {0,1}     candidate c in slot k of local day d
sum_c x[d,k,c] ≤ 1
sum_{k,c | run} x[d,k,c] ≤ 1                     # first-version run frequency/day
sum_{k,c | principal} x[d,k,c] ≤ 2
sum_{k,c | run} x[d,k,c] = 0 for d∈no_run_dates
```

Hard constraints (ordered by validation reason, all required):
1. Owner, valid input, cutoff, actual/history immutable; date no past plan changes. Completed/pinned session cannot be silently removed.
2. Restriction/STOP or inappropriate eligibility; blocked type, unsupported sport, insufficient anchor. In Manual, potentially conflicting user entry remains marked unsanctioned, not FORTH-approved.
3. Physical availability: slot within user availability, time bounds (upper duration + known reservation + transition), no overlap, no-run dance dates, approved days. Availability unknown not infinite.
4. Every rolling 7-day dose dimension, long session upper cap; all future and historical actual loads counted once. Affected window ends through horizon+6 days, using known pinned/forecast future activity conservatively if relevant; beyond horizon unknown no automatic free capacity. Do not authorize invisible future session.
5. Demanding/concurrent compatibility: no two demanding/day, no adjacent demanding dates; cap per rolling 7 days; known/potential heavy lower vs high/long; unknown strain reserved for scheduling when relevant except ordinary dance as user-defined.
6. Rest day, frequency, intensity work cap, approved personal restrictions and all cooldown/one-dimension rules. If fixed life events make constraints impossible -> unscheduled/partial/conflict. No demand to hit every goal.
7. REPLANNER cannot unilaterally change goal, intensity family, approved pins, anchor envelope or volume beyond automatic policy. Scheduler may return REVIEW candidate distinct from auto result.

Objectives, lexicographic (not weighted sum over hard limits):
- 0 feasible only; hard constraints never relaxed to improve utility.
- 1 preserve critical approved primary role(s) where feasible, but do not force if guard/cap says no.
- 2 maximize bounded multi-goal coverage utility from §4.3 within phase/allowed workload.
- 3 prefer recovery spacing and lower compatibility penalty/uncertainty; avoid unnecessary extra dose when same role coverage.
- 4 minimize deviation from active plan: moved session count, type changes, displaced time, preserve user preferences.
- 5 small variety/comparability preference, avoid needless churn.
- 6 stable tie-break local date, slot, session logical ID, template ID/candidate hash.

Only if a user wants higher priority/conflicting goal ranking, different goal profile new version. No high Score or single hero workout changes hard constraints.

```text
rank(plan)= (
  count_protected_primary_roles_safely_covered,
  round(goalCoverage * 10000),
  -stressConflictSoftCost,
  -excessDoseVersusReferenceIfSameCoverage,
  -editCost,
  -noveltyPenalty,
  stableTieKey
)
```
Every edit cost positive; event no-removal. StressConflictSoftCost can rank *allowed* spacing/overlap, not allow forbidden. Soft preference shortage is human-readable unscheduled roles. Goal allocation is utility only, not injury/fitness prediction.

## 9.2 Bounded deterministic search (recommended initial implementation)

Why not a black-box optimizer? The 28-day combinatorial space can explode. Choose candidate pruning + beam search over weekly roles + local repair + independent validation. Deterministic node budget (wall time cap only for resource cancellation, not using incomplete unstable result automatically). Later solver port if measured need.

```text
solve(input):
  baseline = validate_active_revision(input)
  skeleton = build(calendar.fixed, completed, future pinned, no_run_dates)
  slots = expand user availability; max 2/day
  roles = derive phase role deficits and primary protections
  candidates = for each role/day/slot generate & early-filter
  order tasks: pinned required first, then fewest legal slots, primary high, other roles
  frontier = [skeleton]
  for task in tasks:
    next = []
    for state in frontier sorted:
      for candidate/slot in stable order + valid SKIP action:
         if incrementalHardCheck(state,candidate) and completionFeasibleForRest:
            child = add or skip; update rolling counters
            next += child
    if empty: return partial skeleton + reasons
    frontier = best B distinct states by optimistic upper bound + rank
    if nodeBudget exceeded: break with solver status BUDGET_EXHAUSTED
  best = best complete candidate after bounded swap/move local repair
  independently validate all constraints, all windows, all ASTs, approval class
  if not valid or cancellation: hold valid baseline or explicitly reduced safe proposal
  return ranked candidate/diff, unfilled role explanations, solver status
```

Technical defaults: beam width 64; top candidates 8/role per date; node budget 20k–100k config (start 30k); local repairs max 100. Actual values tuned with profiling. Complexity roughly O(T×B×C×K×W) (tasks, beam width, candidates, checks, rolling affected windows ≤7 per changed date per metric); rolling accumulators make most checks O(K×7) rather than replaying all workouts. State contains occupancy, rolling sums/upper bounds, demanding tags, accrued utility and edit cost, fixed session refs. Prune symmetric identical role slots, invalid days first; precompute candidate templates once per snapshot. Build 7-day detailed plan then 8–28 days using same immutable/pinned context, but global final verification across all weeks including boundaries is mandatory. A separate pure validator never trusts optimizer output. Same input+config+nodeBudget canonical identical output. If solver budget exhausted and no validated complete plan, `PARTIAL_VALIDATED` or `NO_SOLUTION`, no auto-publish just because it is best so far. Wall timeout -> keep last valid or review. For growth CP-SAT adapter can turn x and integerized dose into constraints and two-stage lexicographic optimize; no need to claim global optimality of beam search.

## 9.3 Example schedule and conflict explanation

Synthetic seven-day time grid (not a personal prescription):
| Date role | Input | Plan candidate |
|---|---|---|
| Mon | available two separate slots | familiar easy + upper routine if compatible |
| Tue | available | known rest/low |
| Wed | available | approved tempo or rest based on guard |
| Thu | available | easy/cross-training |
| Fri | prior to Sat dance | NO RUN; rest or familiar upper/mobility |
| Sat | folk dance, reserved calendar slot | dance, possible easy only if remaining slots/caps |
| Sun | available | long candidate only if eligible, spacing and caps pass |

If Saturday dance moves to Thursday: Wednesday now no-run and Friday freed. Scheduler does not auto move tempo to Wednesday. If all legal quality slots violate demanding spacing, skip/hold/REVIEW. Text: “Your Thursday dance sets Wednesday as a running-free day. No compatible quality slot remains this week; review the lighter option.” No judgment about fitness or desire.

# 10. Workout Analysis Engine

## 10.1 Felismerés és pairing

Activity linked external plan ID, if available and matches active FORTH session, strong evidence; user link/manual completion can resolve. Else build candidate matches same owner/sport, planned date or approved move date, duration/distance window, rough type, time overlap if available. Never force match just by distance. User can link/unlink; actual remains. Each actual may link one primary logical training session, each session may link one canonical actual (multi-part workout only supported with explicit user-approved aggregate version and no duplicate count; optional future). A planned day may contain two different sessions; use relation uniqueness.

Suggested match score (product heuristics):
```text
date_score: same local date=1, pre-authorized move date=1, else 0
sport_score: same canonical sport=1 else ineligible
duration_score = min(actual_duration, plan_expected)/max(actual_duration,plan_expected)
distance_score similar if both valid
type_score: known matching role=1; compatible=0.6; unknown=null; conflicting=0
match = weighted mean of available terms (date .35, sport .25,
                                          duration .15, distance .15, type .10)
```
For AUTO_PAIR need same planned/moved date, exact sport, valid actual dose (duration OR distance), eligible score≥0.85, next-best gap≥0.15, no other unresolved duplicate or manual contradiction. These are matching thresholds, not performance thresholds. Known external own ID plus consistent actual can pair; conflict REVIEW. Types with same durations but unrelated roles can require explicit link. No distance -> type-only confirm can complete, never invent segment performance. An off-plan actual counts toward load independently, not automatic replacement of other goal. Pair correction recomputes consistency and analysis snapshots, retains audit.

Status: PLANNED, STARTED(optional), DONE_MATCHED, DONE_MANUAL, PARTIAL_EXECUTION, MISSED_CONFIRMED, UNKNOWN, EXEMPT, RESCHEDULED, REPLACED, CANCELLED. Partial as execution assessment distinct from completion pipa; safe shortened session not a punishment (user confirmed completion gets DONE for consistency). Data gap = UNKNOWN, no false missed.

## 10.2 Segment matching

Use best available evidence in order: explicit plan/lap mapping with valid indices -> provider detail intervals (confirmed correct type) -> timestamp/distance stream and deterministic alignment -> only summary mode. Do not invent interval splits when no stream/laps. Intervals API exposes interval detail via intervals=true and streams for some authorized data [R4].

1. Flatten plan AST with occurrence IDs `repeat_id/i/step_id`; exclude optional omitted blocks, preserve warmup/recovery.
2. Normalize actual time/distance arrays; use actual lap boundaries or validated effort/pace change candidates. Time-based steps align elapsed/moving according to step definition, distance-based split at cumulative valid target distance from current cursor (interpolation only short valid adjacent known points, mark inferred boundary). Restart also recognizes pause if supported.
3. Ordered dynamic programming alignment of N expected and M candidate segments; transitions match, skip planned, unplanned actual, split/merge only explicitly allowed with valid data. Enforce chronology, same sample can't be used twice, pauses separate. Costs:
```text
cost(match) = w1*relative_size_error + w2*role_mismatch
            + w3*boundary_uncertainty + w4*measurement_quality_penalty
cost(skip_plan) = configured_missing_cost
cost(extra_actual) = configured_unplanned_cost
```
Initial w=(.40,.25,.20,.15); penalties from documented comparator and coverage, skip penalties configurable via fixture. **Pace performance is not used to pick most flattering split**; alignment uses dose/chronology/role cues. If several plausible alignments, margin quality flag; no auto pace adaptation from low-confidence matches. O(N×M) states with capped step count and plausible boundary candidates; actual 1s streams aggregated/segmented before DP, no O(seconds²).
4. Label each match HIGH/MEDIUM/LOW, source, bound indices, actual elapsed/moving/distance/HR/ascent/effort if available. Compare only supported metrics. Rest step mismatch flags but no punishment for deliberate extra rest.
5. Summary fallback: planned versus actual totals, not "rep 3 too slow". Workout analysis never pretends to have witnessed a workout.

## 10.3 Actual quality metrics (explainable, not gamified)

```text
distance_adherence = actual_run_distance / planned_run_distance if valid >0
time_adherence = actual_definition_time / planned_definition_time if same definition
work_completion = valid delivered prescribed work / planned valid work
speed_error_i = (actual_work_speed_i - target_mid_speed_i) / target_mid_speed_i
pace_in_band_i = approved_lower_speed <= actual_work_speed_i <= approved_upper_speed
in_band_fraction = count(valid in-band matched work reps) / count(valid matched work reps)
rep_consistency = MAD(work_speed matched same-distance/same-duration group)/median(work_speed)
first_last_delta = median(speed last eligible work reps)/median(speed first eligible reps)-1
```
Show coverage on all metrics. Tempo target band not universal "target_mid" if only effort. Movement pause/traffic/weather/terrain self-report flag before grading. If effort-only, completion and feedback only. High HR not proof of failure and faster than target not automatically better. The analysis differentiates planned intention: easy should stay easy, quality needs controlled work, long aim may differ in pace. In-band does not mean safe. Never use race goal time classification.

Actual subtype progression candidate requires relevant target bands, plausible dose completion (e.g. >=80% planned matched work with strong coverage, own heuristic, not "must finish"), appropriate feedback, no worsening pain, repeat comparable sessions. Hard shortfall data flags; target pace change only under §5/§11.
Example fixture 4 × 800m, approved target band in pace terms 5:25–5:35/km; actual 5:28,5:32,5:36,5:45. Valid segments 4, 2 in band (50%). Pace s/km=328,332,336,345. Speed first 3.0488 m/s and last 2.8986; first-last ~-4.93%. This exact pattern is descriptive, not automatic intensity decrease: may be fatigue, terrain, conditions, pacing. One workout produces observation, not anchor change.

## 10.4 Feedback schema

UI (max few seconds): How difficult was it compared to plan? Very easy / Easy / Appropriate / Hard / Very hard (ordinal `difficultyVsPlan`, optional); separately user chooses 0–10 session RPE if desired; comfortable conversation yes/sometimes/no/not relevant; typical/unusual conditions; optional pain/discomfort/illness flag and note. Don't ask talk-test during all workout types, but easy/steady yes. Feedback prompt once per actual primary session, dismiss persists, not daily coercion. No dedicated dance feedback. Text notes remain private, not sent to external LLM; deterministic reasons use structured flag, user can edit/correct. A user note alone does not become invented objective measurement. Negative symptom self-report prompts appropriate review, not a diagnosis.

# 11. Adaptive Decision Engine – policy, kihagyott edzések

## 11.1 A döntés nem egy második önálló tervgenerátor

Trigger → új evidence → optional updated feature/guard → base revision validálás → candidate repair vagy replan → diff → classify → atomic AUTO / REVIEW / BLOCK. Az új evidence nem egyenlő a teljesítményjavulással. A motor normalizált input snapshot és approved policy nélkül csak read/observation. Azonos input fingerprint és decision kind nem generál ugyanazt a proposal-t ismét; rejected proposal új evidence nélkül nem jelenik meg újra.

```ts
type DecisionClass = 'NO_CHANGE'|'AUTO'|'REVIEW'|'BLOCK';
type Decision = {
  id: string; userId: string; baseRevisionId: string; fingerprint: string;
  policyId: string; engineVersion: string; configVersion: string; cutoff: string;
  knownAt: string; classification: DecisionClass; reasons: string[];
  confidence: Quality; changes: SessionDiff[]; sideEffects: SideEffectIntent[];
  affectedWindows: DoseDelta[]; requiresApproval: boolean; expiresAt: string|null;
};
```

### Osztályozási mátrix (induló policy javaslat)

| Változás | Alapértelmezett döntés | Pontos feltétel |
|---|---|---|
| Nincs érdemi változás | NO_CHANGE | új formázás vagy ugyanaz a fingerprint |
| Információ frissítése | AUTO (view only) | actual sync, trend, score, coach note; terv nem változik |
| Ease egy upcoming edzésen | AUTO | csak előre elfogadott policy, duration/dose csökkentés max 10% egy sessionben (és minden guard), warm/cool min sértetlen, nincs típusváltás |
| Lassabb/lazább easy pace band | AUTO | ±1% auto pace cap keretén belül, vagy effort-only safe recommendation; nincs új work demand |
| Kisebb easy/aerobic gyorsítás | AUTO | §5.3 confirmed HIGH, ≤+1% cumulative 14d az approved anchorhoz képest, approved band, no caution, nincs egyéb load/frequency emelés, opt-in |
| Nagyobb tempókorrekció vagy tempo/interval anchor update | REVIEW | minden, ami túlmutat az auto policy-n |
| Edzés egy szabad slotba ugyanazon napon | AUTO | nincs új időütközés, pinned nem módosul, exact same dose és type, user allow |
| Edzés ±1 local napon belüli áthelyezése | AUTO | egyetlen nem key és nem pinned session; 7-day totals/future constraints változatlanul megfelelő, user allow; nincs új demanding szomszéd |
| Key long/tempo/interval dátumváltás | REVIEW | még kisebb move-nál is; ha eredeti nap már tiltott, conflict látható |
| Egyszeri bemelegítés/levezetés finomítás | AUTO | csak csökkentett/azonos összdózis, template kötelező min megmarad, high-work dose nem nő |
| Volumen, high-work dose, frequency, long distance növelés | REVIEW | új envelope, összes progressziós gate; nem automatikus |
| Új demanding template, új sport, replace | REVIEW | familiar safe lighter alternative javasolható, nem auto sport/type csere |
| 2+ sessiont érintő diff, blokk/hetek újratervezése | REVIEW | vagy egy key role törlése |
| User explicit skip/move (engedélyezett kis szerkesztés) | user action | desired-state commit base/constraint ellenőrzéssel; downstream auto/review classifier |
| Aktív pain/illness/STOP | BLOCK + safety alert | nem javasol új hard programot; meglévő terv UNSUITABLE_TO_FOLLOW flag; user review/megfelelő segítség |
| Ismeretlen vagy elavult recovery data | NO_INCREASE | meglévő approved familiar program óvatosan, adatjelzés; nem érvényes gyorsító auto |
| Célidő, goal date, prioritás, policy | user decision | a motor nem írja át saját maga |
| Külső naptár conflict / stale base / privacy | BLOCK/REVIEW | nincs csendes overwrite, nincs export |

A ±1 nap, ≤10%, 1% pace és cumulative limits saját conservative induló **szerződéses** policyk, nem tudományos szabályok. A felhasználó külön jóváhagyja az autopolicy-t on-boardingnál, kapcsolókkal. Manual default AUTO off (csak view update és warning), Guided/Automatic a kiválasztott policy szerint. Bármikor deaktiválható. A minor nem automatikusan „biztonságos”; fresh guard + independent validator minden proposal és commit előtt. Csökkentésnél severity: ha a helyzet nagyobb csökkentést indokol, a figyelmeztetés azonnali, megfelelő review/pihenés javaslat; nem várakozunk jóváhagyásra ahhoz, hogy warningot mutassunk, de a user plan adatot nem hamisítjuk. Nem kell edzés helyett orvosi döntést generálni.

**Anti-ratcheting:** `approvedEnvelopeVersion` csak explicit review után változhat. Auto easy pace kumulatív +1% per 14 days ÉS az utolsó human-approved bandtől +1% max, amelyet új auto alapvonal nem tolhat fel. Egy automatikusan másnapra mozgatott session nem mozgatható tovább végtelen láncban, eredeti user-accepted date-hez viszonyított ±1 nap és cooldown 48h (kivéve új invalid constraint -> REVIEW). Max 10% csökkentés az eredeti aktív user-approved session dózisához, nem minden sync után ×.9. Max 1 automatikus plan mutation/releváns logical session/24h; azonos evidence soha nem ismétli. Ha pozitív és negatív jel ellentétes, guard és caution elsőbbség. Az approval nem tart örökké: proposal expiry default 48h vagy earliest impacted session start/nap kezdete; fresh re-evaluation on approve. A user által elutasított auto felülírása új nagy döntés, nem „visszaállítás” guard nélkül.

## 11.2 Kihagyott edzések

A „nem látok activityt” nem jelenti azt, hogy kimaradt.
```text
if now < due_local_day_end + grace: PLANNED/PENDING
elif provider lacks coverage OR sync failed/restricted: UNKNOWN / ask optional check
elif explicit user completion: DONE_MANUAL or DONE_MATCHED
elif validated match: DONE_MATCHED
elif explicit user skip: MISSED_CONFIRMED or EXEMPT
else: UNKNOWN_NEEDS_CONFIRMATION
```
Default grace 24h (utolsó sync után is a dátumhoz kötött), a provider feed késhet. Információs card: "No matching run found. Did you complete it?" Nem állítjuk önállóan negatívnak. Refresh után a késve jött activityt az eredeti dátumra linkeljük. Ha már elindult újratervezés, aktualizált revision review, nincs duplikált actual. Az engine felismeri a potential missed-et és ajánl alternatívát; a valódi missed állapot megerősített. Az aktuális tervben jövőben előre jelzett missing nap explicit user moved/skip.

| Eset | Döntési lehetőségek |
|---|---|
| 1 nem key session kimaradt | skip vagy egy kompatibilis move/replace, nincs load debt |
| 1 key session kimaradt | review role priority vs remaining windows, lehet skip; nem dupla következő nap |
| 2+ megerősített session vagy 7 nap ismeretlen | re-evaluate coverage, input confirmation; részletes terv review, nem auto-féllapátolás |
| ~14 nap igazolt kültéri futásszünet | RETURN + rekalibráció, no restart at old peak |
| Verseny előtti kihagyás | taper/guard megmarad, nincs compression/catch-up, event date marad |
| Betegség/panasz | safety exception; no performance pressure, review/release |

```text
repair(missed):
  if data gap -> ask confirm, keep uncertainty; no new dose
  candidates = feasible skip
             + same logical session move to allowed gap
             + lower-load substitute from approved compatible template
  validate current+future rolling caps and key/life constraints
  score choices; never sum "missed distance" to next workout
  Return ranked choices with explanation; auto only policy minor move,
    confirmed intentional user action or informed minor lower adjustment
```
Skip (voluntary) vs exempt (safety/rest/user protected time) külön status. Backfill lehet újraszámolni a mérési snapshotot, de a történetileg feljegyzett döntést, jóváhagyást, due commitmentet nem átírni. A score coverage változhat új ténnyel; nem pontkozmetikázás.

## 11.3 Event move, concurrency, plans

Ha tánc dátuma megváltozik: event rule hatályos dátum mentése külön, AI approval nélkül. Expand recurrences → no-run_date változás → alert invalid session. Kisebb nem-key AUTO move ha policy és ennek minden feltétele teljesül; egyébként REVIEW alternatives, az eredeti konfliktusos session látható NOT_RECOMMENDED/CONFLICT; az Engine nem ajánlja tiltott napon végrehajtani. A motor nem szerkeszti a néptánc eseményt úgy, hogy a futás beleférjen.

## 11.4 Tranzakció, verziózás és rollback

```text
evaluate -> decision record
AUTO path and APPROVE path:
  verify auth.uid, active revision = expected base, current policy version
  refetch latest restrictions, sync quality, actuals and calendar changes
  if material changed input -> re-evaluate; no stale apply
  validate(candidate ASTs, full affected rolling windows, constraints)
  transaction: insert immutable plan_revision + changed session_versions
               update active_revision pointer compare-and-swap
               store decision/audit and mutation receipt
               insert outbox export/notification jobs with dedupe keys
  commit
```
Idempotent mutation ID. Régi döntés többszöri click -> ugyanaz a receipt. Stale conflict -> friss diff (409), nincs overwrite. A revíziók csak future session version-re mutatnak; historical actual immutable, user correction új dataVersion. Undo: új kompenzáló revízió a korábbi session állapotokkal, friss guard és hard constraints újraellenőrzésével (nem rollback adatbázis-tranzakció a múltba). Ha a régi állapot már tiltott, alternatívát ad. AUTO log: date, before-after, reasons, evidence summary, version, visszavonási lehetőség. User decline megtartja jelenlegi tervet, safety warning megmarad. External state külön; exporthiba nem semmisíti meg local revíziót.

# 12. Coach Insight, Progress, optional benchmark estimate és Forth Score

## 12.1 Coach Insight – determinisztikus személyre szabott szöveg

Nincs szükség külső generatív AI API-ra. A szöveg alapú insight fact-driven, szigorú reason-code/metric/ref struktúrából készül. A felhasználó dashboardja angol (a meglévő design szerint), magyar tervezési dokumentum. Localization keys, nem összevissza AI felirat.

```ts
type InsightFact = {
  kind:'OBSERVATION'|'CONTEXT'|'ACTION'|'UNCERTAINTY';
  code:string; values:Record<string,number|string|null>;
  unitKeys:Record<string,string>; evidenceIds:string[];
  quality:Quality; applicableTo:string; priority:number;
};
type CoachInsight = {
  activityId:string; sessionVersionId:string|null;
  renderedText:string; facts:InsightFact[]; reportCoverage:number;
  state:'FULL'|'PARTIAL'|'INSUFFICIENT'; configVersion:string;
};
```

Pipeline:
1. Extract verified metrics; if missing, explicit limitation (pl. HR/intervals unavailable).
2. Classify intent: easy, long, tempo, interval, race, strength-type, free activity. Choose most pertinent observation to goal, never fast = always good.
3. Sort safety/context first, then meaningful complete/work/effort, then optional one actionable next observation. Max 2–4 sentences, no guarantee, negative nonjudgmental.
4. Templates bind numerical values directly to units and evidence. No invented adjective "excellent recovery"; if uncertainty, state it. No "we will speed you up" unless actual approved policy decision exists.
5. Recompute on new material feedback/dataVersion; versioned, user can review old insights. Core not dependent on LLM. Optional local wording layer in future only grounded facts, no input to training dose. No health data to external AI without separate explicit consent/design review.

| Reason | Renderable example |
|---|---|
| EASY_EFFORT_ALIGNED | You kept the effort comfortable during this easy run. |
| WORK_IN_BAND_COVERAGE | 3 of 4 confidently matched work segments were within the planned pace range. |
| WORK_LATE_SLOWDOWN | Later repetitions were slower than earlier ones; we need more comparable sessions before changing your pace. |
| CONDITIONS_UNUSUAL | Conditions were different from your usual runs, so this session is not used to increase your estimated pace. |
| HR_MISSING | Heart-rate data is unavailable for this activity; analysis is based on distance and duration. |
| UNKNOWN_INTERVALS | Segment data is not available, so only the full-run summary can be evaluated. |
| HISTORICAL_ONLY | This result reflects past performance, not your current assessed fitness. |
| CAUTION / ACTIVE_RESTRICTION | Training recommendations need review before increasing intensity. |
| MISSED_DATA_GAP | No matching activity is available yet; please confirm completion or refresh the connection. |
| DANCE_PREV_DAY_NO_RUN | This run conflicts with your running-free day before folk dance. |
| AUTO_LIGHTENED | The upcoming easy run was shortened within your approved automatic-adjustment policy. |
| REVIEW_VOLUME | Review the proposed training-volume change before it is applied. |
| PLAN_INFEASIBLE | One or more planned sessions do not fit the current calendar and load constraints. |
| NO_GOAL_VERDICT | Not rendered: a target-time feasibility judgment is out of scope. |

Per-session optional prompt ~2–4 taps, one notification intent only if user wants; the dashboard shows evaluation at activity detail on every valid completed run, no flood of pushes. Source data links internally, not public raw location.

## 12.2 Progress and prediction (not goal feasibility)

Progress metric selectors: last 7/28/90 days, month, year, all time, custom. Comparison periods with same method/units and coverage, chart missing gaps. Separate trend state improving/stable/declining/insufficient. No distance-only improvement label. Personal record by verified activity/race/actual segments and distinct date; questionable GPS no auto PR. Recovery context and known loads distinct; no generalized readiness percentage from aggregate fitness.

Optional current race-time estimate, disabled by default pending validation; user explicitly declined target-time feasibility evaluation. Do not compare predicted number to target or feed target difference to load/pace. Primary current race history / verified recent same-distance event first. For shorter distances with multiple recent comparable competitive efforts, an optional empirical distance-time model:
```text
T(d)=T_ref * (d/d_ref)^k
k_hat = ln(T2/T1)/ln(d2/d1), if multiple comparable same-season evidences
```
A single universal exponent is not suitable for all runners/distances. In particular Vickers & Vertosick found the commonly used Riegel model overoptimistic for many recreational marathon runners [R17]; a systematic review found heterogeneous prediction equations [R18]. FORTH therefore does NOT extrapolate from arbitrary short run to marathon/ultra, does not use goal time to set training pace, does not display tight prediction bands without held-out personal calibration. For optional same/near distance model require enough comparable recent official/verified efforts (at least 3 for fit/check, separate dates, 90d initial window except event history), time held-out errors evaluated; distance within observed range (no extrapolation), reliability flag and broad empirical residual range if sufficient validation; otherwise insufficient data, just past record. This feature can remain Phase 4/off if data insufficient, without affecting planner.

## 12.3 Forth Score — backward compatible v1.0 with 2.0-specific adjustments

Score separate from performance and scheduler. Existing weight protocol Fitness 30%, Consistency 25%, Recovery routine 20%, Lifestyle 25%; all null handling and no punitive streak preserved. The exact habit/log baseline definitions are inherited from FORTH_Engine_Specification_v1.0 §7; implementation summary:

- **Fitness**: each scored sport one approved, positive higher-is-better benchmark (e.g. easy speed for running) even when multiple running goals exist; no multiplying sport weight by focus count. Fixed adequate 28d baseline B_j (≥3 HIGH distinct days, span≥7 days; non-overlap first actual window); V_j current 28d comparable median; q=V/B−1; span=(approved same-unit benchmark improvement target/B−1) if meaningful/valid; otherwise .10 display scale, not required improvement. Explicit race finish-time targets **not used to judge target feasibility**; if unsuitable benchmark span, default. F_j=clamp(50+50q/span,0,100). Sport priority P_j user approved, default Running-first display not forced; F weighted average only valid benchmarks, coverage proportion ≥50% sport priority, at least one. Strength-type pipa alone not measured fitness.
- **Consistency**: 28 closed days; before-due approved session revision considered; each logical session once. DONE, CONFIRMED_MISSED, UNKNOWN; safety/rest/exempt not eligible. eligible = D+M+U, known=D+M, coverage=known/eligible. known≥3 and coverage≥.75 -> C=100D/known; else null. No point for extra km or extra sessions. Approved minor moved session counts on new date; old day exempt. Manual completion and measured performance separate.
- **Lifestyle**: active voluntary habit buckets (daily/weekly, closed effective target version); fixed target t, confirmed d, unknown u. lower=min(d,t)/t; upper=min(d+u,t)/t; exact only if equal. Per habit >=75% target coverage and ≥2 resolved buckets; H=100 × Σ(t*exact) / Σ(t for resolved buckets), equal category weights, >=50% category weight valid etc. as v1. No duplicated sport/mobility credit; supplement schedule user-approved optional, no dose advice.
- **Recovery routine**: sleep target adherence S=mean(100*min(1,sleep duration/approved target)) with adequate valid coverage (>=20 of 28 nights) and meaningful target. A=100 × aligned approved rest days/(aligned+confirmed conflicts) when >=3 resolved and ≥75% coverage. IMPORTANT: dance previous no-run day is calendar preference, not necessarily a rest day (upper strength etc. may be allowed), so only include if separately approved as rest/recovery day; no automatic recovery penalty for dance. R=.7S+.3A when both valid, S only→partial, A alone not enough. NO acute clearance. RHR and HRV are context, not score punishment.
- Valid components i with internal coverage c_i. W=Σw_i valid, effective coverage=Σw_i*c_i valid. ≥3 components, W≥.70 and effective coverage≥.60; otherwise Collecting data. Score round_half_up(Σw_i*value_i/W). Example F70 C85 R75 L90 → 79.75 → 80. Partial score explicitly labels missing and not directly comparable. Same config/mask/protocol/coverage (max 5 percentage point difference) only trend delta. Engine never chases score or auto increases to get higher score.

Notification policy existing: complete score only comparable significant changes (>=5 points vs 7 days earlier, 3 days same direction, new input, 14d cooldown), not repeated low score reminders. Workout reminders evening/morning user preferences, canceled/old rev jobs removed; no user habit supplement changes from performance model. Progress chart separate daily/weekly consistency definitions. Score correction history retains version.

# 13. Persistence, data contracts és API

## 13.1 Logical schema extension (PostgreSQL/Supabase)

Migration additive, prior architecture intact. Physical DDL not run. Every personal row user_id + ownership/RLS, composite FKs or verified owner lookup. Primary system objects ID generally UUID; provider keys opaque strings. Never query another user's activity via same sourceId alone.

| Table | Key/fields | Invariant/index |
|---|---|---|
| integration_accounts | user_id, provider, athlete_external_id, auth_ref, state, last_sync, capability_version | unique owner/provider, auth_ref server-private |
| source_capabilities | integration_id, metric_code, status, checked_at, evidence | per metric/source, not UI guess |
| sync_runs / coverage_manifest | user_id, ranges, status, counts, known_at, reason | indexed user/time; chunks idempotent |
| activities | user_id,id,sport,local_date,started_at,canonical summary,quality,version | unique logical record, date index |
| activity_sources | user_id,activity_id,provider,upstream,id,fingerprint,known_at | unique owner/source/external_id |
| activity_stream_refs | activity_id,type,storage_key,data_hash,coverage,protocol,expires_at | server-private; no public GPS URL |
| activity_features | activity_id, feature_key, values, unit, quality, context_hash,input_version,known_at | unique activity/version/feature/protocol |
| workout_feedback | activity_id,ordinal_difficulty,CR10,talk,conditions,flag,note,known_at,version | nullable values explicit, note private |
| athlete_settings / policies | profileVersion, approved routine, allowed types, time budgets, volume/intensity caps, auto knobs | append-only config versions, approved_at |
| training_goals | goal_id, user_id, priority, target date, event_distance,target_time,focus,status | effective revision; user-editable |
| routine_refs | sport,template/protocol,duration/distance reference, approved cap, evidence refs | user versioned, not stale target |
| schedule_rules / exceptions / personal_events | recurrence, local_date,time slot,type,status | effective dates, recurrence version |
| anchor_versions | feature_group, speed band, evidence refs, confidence, provenance, approval | one active per protocol, prior history |
| trend_evaluations | period, counts, median, confidence,state,fingerprint,cutoff | unique feature/version/fingerprint |
| day_loads | known actual/plan separately, coverage, metrics, flags by date | upsert per version, no false 0 |
| recovery_snapshots / active_restrictions | reasons, coverage,state,expires/review flag | restrictions explicit release, no implicit expiry |
| macrocycles / mesocycles | strategy_id, goal_set, role/phase/budget, dates, forecast version | forecast only, revision history |
| workout_templates | template_id/version, params/schema, tags, valid phase, status | versioned coach-reviewed catalog, no runtime eval |
| plan_revisions | id,user_id,base_revision,policy_id,engine_version,config_version,fingerprint,status,approved_at | active pointer atomically updated |
| plan_session_versions | logical_session_id, revision, date/slot, workout AST, templateVersion, load envelope, goal tags, status, reason | effective user approved history; logical ID stable |
| activity_matches | canonical_activity_id,logical_session_id,confidence,source,version | owner-scoped uniqueness excluding prior superseded links |
| workout_analysis | activityId,linked session version,features,matched segments,coverage,reason,algorithmVersion | idempotent versioned |
| decisions / engine_runs | trigger,base,known_at,cutoff,policy,reason,diff,fingerprint,status | unique dedupe key, trace access |
| insight_records / score_snapshots | value/units,reason,coverage,refs,mask,version,cutoff | no raw health/GPS in log |
| external_session_links | owner/provider,logicalSessionId,external_id,remote_id,lastPushedRevision,state | unique owner/provider/externalId |
| outbox_jobs / mutation_receipts | user_id,key,kind,due,lease,attempts,status,sanitized_error,mutation ID | unique idempotency; worker retry |
| habit and supplement tables | existing v1 architecture | unchanged except score eligible data versioning |

Read models precompute dashboard summaries, calendar day segments, macro volume graph, actual analyses and insights. Do not send raw stream payload on every homepage. API key not in DB publicly readable row; encrypted secret manager/vault with least-privilege backend service (activate rotation/disconnect). User can view provenance and correct data. Exact retention configured, consent required for optional raw import.

## 13.2 Engine contracts

```ts
type EngineInput = {
  ownerId: string; nowUtc: string; localToday: string; cutoff: string;
  engineVersion: string; configVersion: string; templateCatalogVersion: string;
  settings: Profile; approvedPolicy: AutoPolicy|null; goals: Goal[];
  existingPlan: PlanReference|null; calendar: CalendarProjection;
  activitySummaries: Activity[]; featureSnapshots: Feature[];
  dailyWellness: ObservedWellness[]; sourceCoverage: Coverage[];
  feedback: Feedback[]; activeRestrictions: Restriction[];
  priorAnchorState: PaceAnchor[]; priorTrendStates: Evidence[];
  priorDecisionKeys: string[]; habitInputs: HabitSnapshot;
};
type EngineOutput = {
  fingerprint: string; engineVersion: string; configVersion: string; cutoff: string;
  profileState: string; paceProposals: PaceAnchor[]; recoveryGuard: GuardResult;
  macroForecast: Macrocycle; approvedPlanReadModel: PlanView|null;
  decision: Decision|null; analyses: Analysis[]; score: ScoreSnapshot|null;
  insights: CoachInsight[]; dataGaps: string[]; metrics: MetricFeature[];
};
```
All arrays canonical sorted by stable owner/source/localDate/ID then version. Store cryptographic hash of canonical typed serialization with explicit null, cutoff/engine/config/template versions, calendar data version, prior active bases; no sensitive raw string in analytics. A hashed ID in internal log still personal metadata; retention scoped. Calculation precision SI, no non-finite numeric output, round only display. Material change version invalidates relevant caches; no purpose-less global rebuild.

API (logical names, not claims of deployed endpoints):
| Operation | Request / response |
|---|---|
| integration.connect/test | authenticated secret setup → provider account/capability summary; never echo key |
| integration.sync | mode/range/cursor → runId, status counts, gap map |
| engine.evaluate | trigger, expected base version → engineRunId/read models/optional decision |
| profile.configure | desired state + expected version → new config snapshot |
| goals.set | goals/priority/availability desired state + mutationId |
| plan.propose | operation, base, optional pinned intents → candidate/diff/conflicts |
| plan.approve/reject/undo | decisionId, expected base/version, mutationId → receipt |
| session.move/skip/confirm | logical session id + desired state/reason/version → receipt/conflict |
| activity.match/unmatch | canonical actual id+session version + mutationId → new analysis version |
| activity.feedback | desired structured feedback state (optional) + version |
| activity.detail | owned activity id → summaries, optional authorized reduced stream |
| calendar.read / progress.series | window and metric codes → snapshots with coverage/units |
| insight.read / score.read | current or historical feature IDs → facts/reasons/coverage |
| export.retry | owner verified external link/revision → status |
| internal.dispatch | scheduled due jobs with lease, internal-only; no client use |
| account.disconnect/delete/exportOwnData | explicit consent, reauth as necessary, scoped own data lifecycle |

Errors UNAUTHENTICATED, FORBIDDEN, VALIDATION_ERROR, PLAN_CONFLICT, STALE_REVISION, INSUFFICIENT_EVIDENCE, INTEGRATION_UNAVAILABLE, PROVIDER_RESTRICTED, RATE_LIMITED; sanitized user-facing messages with correlation ID, no raw token. PWA offline: cached last read only, offline mutation queue desired-state, mutation_id and base version. Never show offline approval/export as success, never client-side auto plan. Reconnect conflict user review. Logout cache identity separation. Existing push pipeline version-aware and privacy-preserving, no raw health data in notification payload.

## 13.3 Intervals export pipeline

FORTH workout AST → canonical flattened workout description/valid official file format / native Intervals workout DSL, with adapter round-trip contract test before enabling. Output may preserve repeat or flatten. Ensure pace units explicit, provider-defined version/steps; no unverified string grammar. Calendar event stable `external_id="FORTH:"+logicalSessionId`; never write unrelated provider events. Upsert /events/bulk?upsert=true documented [R3], `category=WORKOUT`, `start_date_local` interpreted by local timezone, native description or verified FIT. Date-only workout export time field may require 00:00 local depending provider; label as date-only locally, avoid false intended start time.
- Export only published future sessions and enabled sync permission, not pending draft, not actual event. Worker revision recheck before send.
- Save remote ID + last_pushed_version. Timeout -> reconcile by stable external_id before retry. Provider upsert matching client ownership; still store mapping and enforce owner. External edit detected? local plan conflict shows option retain FORTH or review external changes; no destructive overwrite. Superseded job cancels; own deletion allowed if remote verified.
- Step unsupported (e.g. dual caps/open) -> local description remains source truth, explicit simplified or LocalOnly; no silent changed pace/time/distance. Tests known round-trip parse for warmup/repeat/recovery/cooldown and output max dose. No success promise to Huawei GT2, no unsupported watch upload.
- Push credentials scoped server. Export errors don't roll back valid local plan. Export state Pending/Exported/Failed/LocalOnly, retry separate; no actual data invented.

# 14. Efficiency, Reliability & Privacy

## 14.1 Miért lesz gyors és skálázható?

- Summary-first import; stream csak needed for planned/ambiguous/work/calibration/selected detail. Time series single pass O(n) feature extract; laps bounded DP alignment not raw point-to-point O(n²). Cache derived metrics and provenance keyed source version.
- Use daily aggregates/rolling windows with prefix sums for dose windows, small fixed compare windows for trend. Recompute only affected dates from correction, plus forward dependencies (28/90 day trend windows as required). Stable indexing user_id/local_date, feature_key, revision, job due. Backfill batches no homepage blocking.
- Candidate pruning before beam; top few safe parameters instead of millions of generated variants. Memoize template build by parameter/anchor/config fingerprint; small domain. Full look-ahead calendar forecast device independent. Cache dashboard reads and async scheduler. Data ingestion and solver no sync inside each inner loop.
- One per-user sync lease and per-user mutation serialisation. Outbox workers queue, backoff, per-provider concurrency; don't call external API every time dashboard opens in same window. Cron minimal due jobs; no always-on expensive realtime ingest.
- No GPU, LLM token cost, ML training infrastructure needed. Modular monolith initially single-user and later multi-user queue. Versioning is crucial for valid reproducible Backtest and rollback.

### Performance targets (engineering SLO goals, NOT measured)
| Task | Initial target environment / qualification |
|---|---|
| Cached dashboard read | p95 <300 ms backend on warmed DB, no external API |
| Daily local recompute | p95 <500 ms for single user 90d features cache, excluding full stream parse |
| 28-day plan generation | p95 <2 s representative constrained cases on selected server; budget cap and partial path |
| Activity parse | O(n) raw sample count; e.g. 1h 1Hz data, benchmark actual parser |
| Initial 1y backfill | async, progress and resumability; no fixed external latency SLA |
| Same input deterministic | 100% same output hash for fixed config/inputs in golden tests |
| Duplicate load | 0 confirmed duplicate counting in fixtures |
| Hard constraint violation | 0 in generated approved plans, tested via independent validator |

Before production benchmark with 1, 10, 100 synthetic users, ≥1y history each, realistic concurrent opens, long race data 3–8h and large histories. Record p50/p95/p99, timeout status, candidate count, cached read vs cold backfill, provider 429, memory peak. Do not represent target figures as verified throughput. If p95 not met, profile and prune solver or move to queued job; do not cut safety validation for speed. Deterministic resource budget and cancellation must leave valid existing plan or explicit pending/partial.

## 14.2 Security and user control

- Owner-scoped RLS on every personal table, audited auth checks on every server action. Cross-user IDs in request never suffice. Secret storage only server; API key rotation, revoke integration. No logs of credentials, raw routes or unneeded wellness values. Later OAuth scopes minimal (ACTIVITY:READ / WELLNESS:READ, CALENDAR:WRITE only opted-in), check living API terms and privacy obligations before launch. User-owned files direct import, no unauthorized source data.
- Stream storage private, retention policy initial proposal raw cache 30 days recent and on-demand (persist only necessary derived features; actual summary retained). User may choose to retain own original files explicitly; deletion covers associated caches/features, backups have documented retention. Backup restore and data export/disconnect tested. Restriction status sensitive; no public sharing or third-party send by default. GPS home/work patterns not exposed in public links/notifications.
- Versioned config, feature protocol, approved envelope and template version; changes audit. Auto changes transparent with disable/undo; user owns goals. No times or world records guarantee. No inference of personal medical condition from sensors. Wellness optional; no forced weight input or calorie prescription.
- Request source rate-limit and terms; no circumvent blocked provider stream. Provider privacy and terms can change (current docs note restrictions uncertainty beyond Strava too). Gate 0 recheck before integration. App open offline shows freshness not false zeros.
- State machine: restrictions cannot be cleared by Score or high training utility. If user asks manual invalid workout, show constraint conflict/no engine-approved plan and appropriate safety guidance; manual personal record is possible but does not become a recommendation.

# 15. Engine Configuration, ellenőrzés és implementáció

## 15.1 Versioned policy configuration

Az alábbi induló **termékparaméterek**, NEM univerzális sportélettani/adagolási vagy egészségbiztonsági küszöbök. Konkrét személyes kerethez a felhasználó megszokott aktivitása és a megfelelő szakmai validáció szükséges. A küszöbök módosítása versioned rollout, új Backtest, nem rejtett változás. A runtime nem hard-code-olja szétszórva ugyanazt az értéket.

```json
{
  "engineVersion": "2.0.0",
  "configVersion": "2.0.0-draft.1",
  "templateCatalogVersion": "2.0.0-draft.1",
  "planning": {
    "detailedDaysDefault": 28,
    "detailedDaysMin": 14,
    "operationalFocusDays": 7,
    "mesocycleWeeksRange": [2, 6],
    "maxPrimarySessionsPerDay": 2,
    "maxRunsPerDay": 1,
    "maxDemandingSessionsPerDay": 1,
    "rollingWindowDays": 7,
    "maxDemandingDaysIn7d": 2,
    "minimumExerciseFreeDaysIn7d": 1,
    "forbidAdjacentDemandingDays": true,
    "preferredConcurrentGapHours": 3,
    "volumeProposalMultiplier": 1.05,
    "longDistanceProposalMultiplier": 1.05,
    "longLookbackDays": 30,
    "minimumEligibleLongSamples": 3,
    "returnReviewAfterDaysWithoutConfirmedRun": 14,
    "danceProtectedPreviousDays": 1,
    "danceProtectedFollowingDays": 0,
    "danceDayReservedHard": false
  },
  "features": {
    "initialAnchorDays": 21,
    "minimumEasyDays": 3,
    "minimumEasySpanDays": 7,
    "easyTrendWindowDays": 14,
    "workTrendWindowDays": 21,
    "minimumWorkDaysEachWindow": 2,
    "minimumJointStreamCoverage": 0.8,
    "steadyDurationTolerance": 0.2,
    "typicalTemperatureToleranceC": 5,
    "comparableHrToleranceBpm": 5,
    "confirmationMinDelayDays": 7,
    "confirmationMinNewEasyDays": 2,
    "initialDirectionalNoiseFloor": 0.02,
    "minimumDirectionalSupport": 0.6666666667,
    "paceProposalMaxRelativeChange": 0.02,
    "paceCooldownDays": 14,
    "benchmarkCooldownDays": 28,
    "optionalCriticalSpeedEnabled": false,
    "optionalRaceEstimateEnabled": false
  },
  "recovery": {
    "baselineDays": 28,
    "rhrMinValidDays": 14,
    "rhrCautionMinBpmAboveMedian": 5,
    "rhrMadMultiplier": 2.5,
    "sleepShortfallSignalMinutes": 60,
    "rpeCoverageMin": 0.8,
    "independentCurrentSignalMin": 2,
    "currentSignalMaxHours": 48,
    "knownLoadReviewRatio": 1.10
  },
  "autoAdjust": {
    "requiresExplicitPriorConsent": true,
    "manualModeDefault": false,
    "maxEasyPaceIncreaseRelative": 0.01,
    "maxPaceIncreaseCumulative14dRelative": 0.01,
    "maxSessionDoseReductionRelative": 0.10,
    "maxMoveDaysFromApprovedDate": 1,
    "maxAffectedSessions": 1,
    "autoMoveCooldownHours": 48,
    "majorRequiresApproval": true,
    "proposalExpiryHours": 48,
    "missedWorkoutGraceHours": 24
  },
  "solver": {
    "beamWidth": 64,
    "maxCandidatesPerRoleDay": 8,
    "maxNodes": 30000,
    "maxRepairMoves": 100,
    "maxRepeatDepth": 2,
    "maxFlattenedSegments": 60
  },
  "sync": {
    "openCoalesceMinutes": 15,
    "recentOverlayDays": 14,
    "initialRecentDays": 90,
    "defaultBackfillDays": 365,
    "summaryBatchDays": 30,
    "rawStreamCacheDays": 30
  }
}
```
Config validator: positive/finite, numeric fractions [0,1] where applicable, min<=default<=max, weights normalize, cap cannot conflict hard safety rules, date/timezone valid. `no_run_dates` dynamic from events, no hardcoded Saturday. Auto config disabled until explicit user policy adoption; advanced models off pending acceptance. Personal phase/role/template parameter grids not global defaults: filled by approved routine and evidence; config JSON deliberately not claiming personalized intensity. Not all markers can be set by user (e.g. integrity, permission, active restriction gates); UI exposes preferences, not disable-all-safety switch.

## 15.2 End-to-end synthetic walkthrough

Example A (historical data sufficient, no active restriction, known synthetic baseline; not user's current program):
- Profile Guided, primary long-distance priority 5, speed 3, strength maintenance 2; established three runs/week, one upper routine; recent routine approved minutes 145, run-distance=18 km, long max=7 km. User-selected Sat dance, Fri blocked. Max demand hard days=2 based on history (tempo and long distinct days), approved cap even if actual shorter. Assume all older affected rolling-window amounts are no higher than the comparable stable cadence—real solver calculates them, not just the ISO-week total.
- Candidate role: Mon familiar easy up to 5 km/40min, Wed familiar tempo up to 6 km/47min, Sun long up to 7 km/55min. Sum 18km, 142min, high work within separately verified approved cap. Upper routine Tue or Mon if all-sport and daily time cap allow. Fri no run, other days flexible, no forced catch-up. Validate all windows.
- Mon completed at actual 5.0 km/38min, effort appropriate (if reported). Actual replaces planned dose 5km/40min in load accounting; 2 planned minutes not a new goal. Match evidence sufficient, coach insight fact.
- Tue sleep/HR caution from valid inputs → Wed hard candidate not auto-optimized faster. If key role requires review, show lighter/rest alternative, warning remains until review. Caution no pace increase.
- If instead guard normal but Wed actual interval split slowdown (fixture §10.3), store observation; one bad run not trigger permanent anchor decrease.
- User moves dance from Sat to Thu. Wed no-run now; key session conflicts. Do not silently move key to Thu or pile with Sun; scheduler options skip, move to viable slot if all rules and user approve, or a reduced familiar alternative. If no feasible option, block current Wed recommendation, preserve life event.
- If later one easy session is 30min and user opts into minor change, 27min proposal is −10%, one affected session, unchanged type/role, within approved policy and warm/cool min, no increased pace/load -> AUTO. Original 30min remains audit anchor; next sync can't reduce 27 to 24.3 automatically under same minor policy. If a bigger change warranted, REVIEW and explicit warning.

Example B (initial history restricted):
- Activities list available but Strava-source history unavailable -> coverage PARTIAL/RESTRICTED, no verified rest days, no approved hard or long capability. Older known race time display only. User imports own FIT/TCX and confirms familiar routine.
- Duplicate imported run matches same provider session → one canonical ID. Verify own data + correct stream quality, no inferred HR.
- First adequate easy calibration sample day counts below threshold → effort-only; after evidence matches and ≥3 days span≥7, candidate anchor REVIEW.
- No fresh wellness/feedback coverage -> LIMITED_DATA, not automatic speed increase. Long history missing -> no new longer session. User receives clear “more comparable data needed”.

## 15.3 Acceptance tests

All synthetic; tests prove algorithm/contract properties, not sport outcomes. asterisk denotes launch blocker acceptance. Implementation suite runs unit/golden/property plus provider contract staging. Test IDs stable.

| ID | Scenario | Expected |
|---|---|---|
| D01* | same provider ID repeated identical sync | one activity, same canonical fingerprint, no duplicate load |
| D02* | same actual from two verified source IDs | one canonical activity with both sources |
| D03* | two similar simultaneous runs ambiguous | review, no false merge, incomplete metric coverage |
| D04* | upstream Strava history inaccessible; API success empty | RESTRICTED/UNKNOWN, no confirmed rest or missed |
| D05* | 401/403 after prior sync | preserve prior data, stale display, no escalation |
| D06* | 429 with Retry-After, partial batch | backoff, resume checkpoint, idempotent |
| D07* | manual user correction after original import | new version and affected feature/score recalc, historical decisions unchanged |
| D08 | indoor treadmill in history | retained separately, not eligible outdoor anchor |
| D09* | invalid time or zero distance | no NaN/Infinity; unsupported pace, partial summary |
| D10 | watch HR dropout/spike/route hills | only valid supported metrics, no false faster anchor |
| D11 | source record corrected timezone midnight/DST | local day/week right, rematch/revalidate |
| D12* | own files untrusted parser invalid/oversize | reject parse/size limits; no service crash, no injection |
| P01* | no recent valid runs, old marathon only | OBSERVING, no numeric intensity invention |
| P02* | 2 recent HIGH days | insufficient anchor; effort-only/user anchor |
| P03 | 3 distinct HIGH days span 7+ days | calibrate proposal, not auto activate |
| P04* | old=[2.50,2.50,2.50], new=[2.48,2.50,2.05] | median 2.48, -0.8%; no speed change |
| P05* | old 2.50, new [2.58,2.60,2.62] | +4%, candidate; confirmation+review required |
| P06* | repeated same data 7 days later with no new samples | NOT confirmed |
| P07* | confirmed candidate 2% increase | REVIEW, max 1% AUTO band |
| P08* | candidate passed but new pain/unknown recovery | no increase, STOP/LIMITED |
| P09 | equivalent speed lower wrist HR under changed device | no merged compare group |
| P10 | heat/unusual conditions and slower run | observation, no forced permanent decline |
| P11 | matched work reps and poor late consistency only 1 session | insight only, no automatic hard pace upgrade |
| P12 | empirical CS fixture (t=180,360,720; d=740,1280,2360) | CS=3, D'=200; informational only |
| P13* | malformed/insufficient/negative CS fit | unknown, no predicted pace |
| P14 | old PR faster still historical | PR display, not current pace |
| L01* | 45min×3 + 35min×5 actual RPE | known load 310 AU, distinct sport tags |
| L02* | missing actual RPE and planned RPE set | actual AU null, coverage lowered, no substitution |
| L03* | plan 60min, linked actual 50min | actual 50min only, no double count |
| L04* | 180,200,190,210 duration baseline | median 195; proposal cap 204; no auto dose increase |
| L05* | 30d eligible long max 10km, candidate 12km | reject, no recovery bonus override |
| L06* | all sport minutes cap valid but high-work cap exceeded | reject |
| L07* | actual past already over cap | no new added dose in impacted window |
| L08* | two demanding sessions same day | reject |
| L09* | demanding days adjacent across week boundary | reject (rolling, not ISO reset) |
| L10 | easy + upper routine within slots and cap | allowed candidate |
| L11* | lower strength heavy + interval day | reject/conflict |
| L12* | 7 rolling days with no full rest option | partial/review, not forced extra workout |
| L13* | active pain despite high score and data | STOP/REVIEW |
| L14* | sleep duration+sleep score only cluster | not 2 independent signals |
| L15 | intentionally deloaded week | do not interpret as decline, no auto catch-up |
| L16* | unknown duration on unknown non-dance sport | not free capacity, hold/review |
| C01* | Sat dance | Fri run forbidden; Sat/Sun not automatically forbidden; no dance AU |
| C02* | Fri dance changes to Tue | Mon no-run; Thu protection removed if no other event |
| C03* | Sat+Sun dance | Fri + Sat no-run; Sun not prohibited by this rule |
| C04* | cancel only Sat occurrence, another event still protects Friday | preserve conflicting rule union |
| C05* | hard primary and secondary goals compete for one slot | prioritize valid primary role; no extra hard |
| C06 | workout contributes to endurance and OCR | two goal credits, one actual/physical dose |
| C07* | user disables intervals | no INTERVAL template, no hidden type substitute |
| C08* | impossible manual pinned day with constraint | conflict flag, no approved auto overwrite |
| C09 | Guided no race date | rolling development cycle |
| C10* | race date close, low history | no compress/panic volume; no target feasibility verdict |
| C11 | two races overlap taper windows | review main priority, fixed dates preserved |
| W01* | nested repeat flatten + omitFinalRecovery | expected order, only final recovery omitted |
| W02* | zero/negative segment, invalid band, huge repeat | validator rejects |
| W03* | mixed duration/distance exceeds upper session bound | reject or validated regeneration, no silent truncation |
| W04* | missing pace anchor and effort fallback blocked | template ineligible |
| W05 | comparable easy workout repeated | diversity score does not suppress benchmark repeat |
| W06* | terrain protocol hill vs flat | no direct flat-pace calibration |
| S01* | same input/order random source rows | same canonical fingerprint/output hash |
| S02* | solver timeout or node limit | no unvalidated auto plan; explicit partial/hold |
| S03* | candidate valid individually, exceeds rolling cap together | global validator rejects |
| S04 | primary goals not fully achievable by slots | partial plan with reasons, not error spam |
| S05* | availability DST day and pinned AM/PM | correct local slots and time arithmetic |
| A01* | actual valid single same day with unambiguous linked dose | matched once |
| A02* | two planned similar and one unlinked actual | ambiguity review; no forced match |
| A03 | actual without streams/laps | summary only; no invented rep stats |
| A04* | partial rep / extra recovery | ordered alignment, no reuse of same samples |
| A05 | 4 × 800 example 328,332,336,345s/km | in-band 2/4; first-last speed delta ~-4.93% |
| A06* | user confirms shorter workout | correct actual, distinct adherence; consistency according to confirmed completion |
| A07* | same data auto approval attempted twice | one mutation/revision/outbox |
| A08* | increase volume 1% | REVIEW regardless of small size |
| A09* | easy pace +2% or interval anchor change | REVIEW |
| A10* | auto pace +1%, then +1% repeated from new anchor | second escalation blocked by original envelope & cooldown |
| A11* | minor session 30→27min then repeat 27→24.3 from same origin | second not AUTO; no ratchet |
| A12* | user disables autopolicy / Manual default | no automatic plan mutation |
| A13* | proposal generated but guard changes before approval | stale recheck/review/block |
| A14* | data gap after due day | UNKNOWN, no false skipped; one prompt dedupe |
| A15* | late actual after potential miss | match historical actual, no duplicate planned catch-up |
| A16* | 14d confirmed break | RETURN, new assessment; no old peak resume |
| A17* | declined plan identical fingerprint | no resurfacing absent new evidence |
| A18* | Undo old session now conflicts with dance | review alternate, never invalid rollback |
| I01* | coach absent HR/stream | explicitly missing; no fabricated metric |
| I02 | overperformed easy pace with high effort | no unconditional praise of faster pace |
| I03* | user target time changes | no feasibility rating or automatic pressure |
| I04* | score high, recovery guard stop | no increase |
| I05* | 9D 2M 1U | C=81.82, coverage=91.67%, no false negative unknown |
| I06 | full score F70 C85 R75 L90 | raw=79.75, display80 |
| I07* | score partial mask differs | not comparable; no progress inflation |
| E01* | export timeout then retry | reconcile stable external_id, no duplicate event |
| E02* | old outbox job runs after newer revision | skip/reconcile, no stale overwrite |
| E03* | export targets provider foreign event | forbidden, never delete unrelated event |
| E04* | provider cannot round-trip pace/segments | explicit LocalOnly/simplification review, no false ready |
| E05* | another user ID/activity ID request | FORBIDDEN, no leak |
| E06* | queue duplicate offline mutation / stale base | idempotent or conflict; no silent win |
| E07* | secret pasted in log path | sanitizer, do not log; no secret in client |
| E08* | logout / user switch | no user cache leak |
| E09* | user disconnect/delete | consent scoped deletion, worker stops; no orphan export |

## 15.4 Property-based tests and replay

Generate random but valid user profiles with varying:
- local timezone including DST, multiple dance recurrences/exceptions, time slots, pinned/unpinned workouts, 1–7 active goals, disabled template combinations;
- activity gaps, duplicate overlaps, corrections, missing HR/pace, negative quality, stream gaps, source restrictions, 7+ year historical sessions;
- race dates (before/after current date, same week), hard days, multiple sports, zero evidence, conflicting caps.

For each generated approved plan assert:
```text
no invalid template; no forbidden day/run; no overlap; no forbidden concurrent pair;
no cap violation on ANY rolling window, including historical actual and future pinned;
no duplicate load; one logical session commitment; immutable past;
no increase with STOP/CAUTION/LIMITED; no AUTO major/minor-ratchet;
every number finite or explicit null; same input same canonical fingerprint;
no forbidden owner/cross-scope; never judge time goal feasibility.
```
Golden tests store input/result fixture JSON plus expected reason codes; do not snapshot arbitrary translated prose rather than structured facts. Unit tests for pace conversion, robust stats, clamping, rest/dance recurrence, flatten, cap upper, DP matching, diff, logger redaction and score. Integration tests using mock/provider test account and live contract only owner consent; no connected real-user mutations until export opt-in. Load test first single user, then small cohorts.

### Backtesting protocol (offline historical replay)

Replay rows sorted by **known_at** and actual timestamps; on each historical day snapshot only evidence available by cutoff. No hindsight, future data leakage or later correction pretending known earlier. For imported bulk history where original known_at absent, synthetic replay known_at=estimated timestamp, label “reconstructed” and do not claim exact retrospective recommendation. Keep explicit unknown historical recovery and planned commitments; future actuals only used to compare forecast suggestion, never to fit earlier recommendation. Do not infer former symptoms. Fix config/schema version before replay.
1. Baseline rules (v1 conservative policy) versus v2 candidate, same inputs. Model comparisons holdout (chronological split by time/order, not random adjacent days).
2. Metrics: unsupported numeric target %, incorrect missed/duplicate flags, hard constraint violation count, number of proposals/auto diffs, churn per 7/28d, coverage, user-consented anchor adoption, compare latest observed performance to predicted band where actually comparable.
3. Evaluate pace MAE (seconds/km, comparable same effort), median absolute error, empirical interval coverage (if sufficient holdout), actual adherence/reason classification accuracy with manual labels, planning feasibility rate and p95 generation time. Cannot evaluate causal performance gain on historical counterfactual plan never followed. Injuries not predicted/measured; no medical efficacy claims.
4. Human review: sample artifacts and reasoning, source lineage, data gaps; verify proposed intensity/day constraints, coach review of template matrix. First deployment shadow mode (calculate but don't apply), then user review-only, then minor auto scope after validated shadow diff and explicit consent.
5. Ongoing monitoring: false positive auto changes, user overrides, data quality degradation, sync restrictions, solver fallback count. Disable auto on feature flag rollback if guard bug; preserve local plan and audit.

### Numeric fixture sanity checks to run immediately during implementation

```text
speed 2.5 -> 400 s/km -> 6:40/km
pace +2% speed -> 2.55 -> ceil(392.156/5)*5=395 s/km -> 6:35
pace +1% speed -> 2.525 -> ceil(396.039/5)*5=400 s/km -> 6:40
median(180,190,200,210)=195; floor(1.05*195)=204
tempo first vs last speed 1000/328 vs 1000/345 -> (328/345 -1)*100=-4.9275%
score .30*70+.25*85+.20*75+.25*90=79.75 ->80
body AUs 45*3+35*5=310
```

# 16. Delivery roadmap, research basis, uncertainties

## 16.1 Recommended implementation sequence (product development, not claims of delivery)

| Gate | Deliverable | Exit criterion |
|---|---|---|
| G0 Integration spike | Intervals capabilities on real personal account; own-file import path | verified coverage and restricted-source handling; no key exposure |
| G1 Data core | schema+RLS, summary/backfill/dedupe/coverage/canonical features | D-series acceptance; repeatable correct aggregates |
| G2 Profile + recovery | goals/modes, routine, guard, dance calendar, simple effort plans | P/L/C basic safety tests; first plan review |
| G3 Workout compiler | versioned outdoor templates, typed AST, range validator, display | W-series and representative prototypes validated; no invented pace |
| G4 Planner | periodization, constrained candidate generation, bounded solver, review | S/C/L tests; rolling 28d + macro forecast |
| G5 Analysis | actual pairing, segment metrics, coach insight, progress | A/I tests, summary fallback, matched workout |
| G6 Adaptive policy | minor auto/review/undo, miss detection, backtest + shadow | no ratchet, stale/restriction, approval test; explicit user policy |
| G7 Export + harden | owned workout export, retries, offline, performance replays | export contract round-trip + security + measured SLO |
| G8 Optional refinements | validated CS/benchmark, informational race estimate, stronger solver if needed | evidence validation before feature activation |
| Later | detailed strength exercise generator, advanced integrations, multi-user OAuth | distinct review; not first release |

First usable product is not dependent on prediction, an advanced solver, precise HRV, raw GPS or all history. Core value: real history + reliable outdoor generator + adaptive plan with transparent guard and user control. Constraint validation mandatory before enabling write; G0 source capabilities may change which features are available. Implementation estimates intentionally not provided; actual team/RLS setup, provider capabilities and selected UI affect effort.

## 16.2 Evidence sources (verified research and official docs, 2026-12-21)

Sources below inform the approach. They do not validate FORTH's specific caps, heuristic scores, auto policy, dose choices or individual recommendations. Source IDs cited inline throughout the spec. Summaries are original paraphrases. Official integration contracts must be rechecked against current Swagger/API terms when implementing.

| ID | Source and URL | Design use |
|---|---|---|
| R1 | Intervals.icu, API access to Intervals.icu, maintainer guide – https://forum.intervals.icu/t/api-access-to-intervals-icu/609/1 | Basic Auth, OAuth, rate limits, data restrictions including Strava. |
| R2 | Intervals.icu, API Integration Cookbook – https://forum.intervals.icu/t/intervals-icu-api-integration-cookbook/80090 | Activities, wellness, own files, optional webhook, current API behavior. |
| R3 | Intervals.icu, Uploading planned workouts – https://forum.intervals.icu/t/uploading-planned-workouts-to-intervals-icu/63624 ; Downloading planned workouts – https://forum.intervals.icu/t/downloading-planned-workouts-from-the-api/93737 | Calendar upsert, external IDs, workout structure and formats; not watch-sync promise. |
| R4 | Intervals.icu maintainer, activity details/intervals – https://forum.intervals.icu/t/api-access-to-intervals-icu/609/14 ; streams details – https://forum.intervals.icu/t/api-access-to-intervals-icu/609?page=7 ; practical .json route – https://forum.intervals.icu/t/access-activities-streams-via-api/101065 ; OpenAPI https://intervals.icu/api/v1/docs/swagger-ui/index.html | Segment and stream availability conditional, adapter verification. |
| R5 | Kenneally, Casado & Santos-Concejero (2018), The Effect of Periodization and Training Intensity Distribution on Middle- and Long-Distance Running Performance: A Systematic Review. DOI 10.1123/ijspp.2017-0327 – https://pubmed.ncbi.nlm.nih.gov/29182410/ | Structured periodization, low-intensity dominant models. |
| R6 | Rosenblat et al. (2025), Which Training Intensity Distribution Intervention will Produce the Greatest Improvements...? IPD network meta-analysis. DOI 10.1007/s40279-024-02149-3 – https://pubmed.ncbi.nlm.nih.gov/39888556/ | No one-size-fits-all intensity distribution; level matters, not hardcoded 80/20. |
| R7 | The Association Between Running Injuries and Training Parameters: A Systematic Review – https://pmc.ncbi.nlm.nih.gov/articles/PMC9528699/ | Evidence conflicting, no validated universal weekly 10% prescription. |
| R7a | Wang et al. (2023), Effects of tapering on performance in endurance athletes: A systematic review and meta-analysis – https://pubmed.ncbi.nlm.nih.gov/37163550/ ; Bosquet et al. (2007) – https://pubmed.ncbi.nlm.nih.gov/17762369/ | Taper as phase; evidence for volume reduction in studied contexts, not a user-specific recipe. |
| R8 | Lipková et al. (2025), Field-based tests for determining critical speed among runners and its practical application: a systematic review. DOI 10.3389/fspor.2025.1520914 – https://pubmed.ncbi.nlm.nih.gov/40134905/ | Protocol-specific CS modeling, no mandatory maximal test. |
| R9 | An Examination and Critique of Subjective Methods to Determine Exercise Intensity: The Talk Test, Feeling Scale, and Rating of Perceived Exertion (2022) – https://pubmed.ncbi.nlm.nih.gov/35507232/ | Effort/talk feedback as intensity clue, not universal zones. |
| R10 | Haddad et al. (2017), Session-RPE Method for Training Load Monitoring: Validity, Ecological Usefulness, and Influencing Factors. DOI 10.3389/fnins.2017.00612 – https://pubmed.ncbi.nlm.nih.gov/29163016/ | sRPE, actual duration×reported CR10. |
| R11 | Saw, Main & Gastin (2016), Monitoring the athlete training response: subjective self-reported measures... systematic review. DOI 10.1136/bjsports-2015-094758 – https://pubmed.ncbi.nlm.nih.gov/26423706/ | Short optional subjective feedback complements sensors. |
| R12 | Validity of Wrist-Worn photoplethysmography devices to measure heart rate: A systematic review and meta-analysis (2020) – https://pubmed.ncbi.nlm.nih.gov/32552580/ | Wrist HR measurement quality and context. |
| R13 | Schumann et al. (2022), Compatibility of Concurrent Aerobic and Strength Training for Skeletal Muscle Size and Function – https://pubmed.ncbi.nlm.nih.gov/34757594/ | Concurrent scheduling, muscle/effort specificity, not rigid universal hours. |
| R14 | IOC consensus statement on recommendations and regulations for sport events in the heat – https://stillmed.olympics.com/media/Documents/Athletes/Medical-Scientific/Consensus-Statements/Recommendations-regulations-for-sport-events-in-the-heat-2023.pdf | Context and effort priority in unusual heat; no heat training prescription in FORTH. |
| R15 | How much running is too much? Identifying high-risk running sessions in a 5200-person cohort study (2025) – https://pubmed.ncbi.nlm.nih.gov/40623829/ | Session-size spike signal from observational study; separate single-session cap, not causal risk prediction. |
| R16 | Google OR-Tools, Constraint Optimization – https://developers.google.com/optimization/cp | Technical basis for optional constraint solver; initial bounded TS solution chosen for efficiency. |
| R17 | Vickers & Vertosick (2016), An empirical study of race times in recreational endurance runners – https://pubmed.ncbi.nlm.nih.gov/27570626/ | Caution re short-distance extrapolation to marathon; optional current estimate only. |
| R18 | Prediction Equations for Marathon Performance: A Systematic Review (2019) – https://pubmed.ncbi.nlm.nih.gov/31575820/ | Heterogeneous model accuracy; no single universal estimate. |
| R19 | Runna public support, How Does Runna Build Your Training Plan Around Your Current Fitness? – https://support.runna.com/en/articles/15231838-how-does-runna-build-your-training-plan-around-your-current-fitness ; Pace Insights – https://support.runna.com/en/articles/14656203-what-are-pace-insights-and-how-do-they-work ; Plan Realignment – https://support.runna.com/en/articles/18514748-how-to-use-the-plan-realignment-feature | Publicly observed capabilities as comparison; independently designed rules and interface. |

## 16.3 Decisions made in design without exact prior user numbers

A felhasználó a high-level funkciókat és a néptánc/módosítás/strength-scope szabályokat jóváhagyta. A végrehajtáshoz én javasoltam az initial config konkrét számait (pl. 1% minor easy pace, 10% minor könnyítés, 1 nap move, 48h expiry, 2 main sessions/1 run per day, personal cap +5% proposal, pace evidence ablakok, solver budget és cache TTL). Ezek beleegyezés és teszt után élesíthetők, nem tudományos univerzális határok. Rutinhistory és Intervals account adatok nem álltak rendelkezésre; személyes edzésadagot nem határoztam meg. A motor teljesítménymodellje és terhelési szabályai sem prospektíven validáltak. A CS/race prediction opcionális, default off, nincs target-time feasibility. A meglévő Forth Score v1.0 szokás- és alvásrutin részletei normatívak, ahol a jelen változat nem írja felül őket. Az új néptánc no-run szabály nem automatikus Recovery-score büntetés.

**Következő lépés:** G0 élő, engedélyezett integrációs adatpróba és G1 normalizált típusok/fixture-ek implementációja, nem egy promptból az egész dashboard és edzésterv automatikus élesítése. A dokumentum fejlesztési alap, nem tényleges alkalmazás vagy tesztsiker-állítás; az algoritmusokat unit/integration/replay tesztekkel, sport-szakemberi review-val és előzetes shadow futtatással kell kiadni.
