# FORTH Gym Engine

## Audit és megvalósítás

A kiindulópont a FORTH Pages éles forrásának Git-commitja, `b6d2509`. A Desktop eredeti checkoutja külön folyamatban lévő módosításokat tartalmaz. A fejlesztés a `forth-gym-engine` worktree-ben, az önálló `forth/gym-engine-staging` ágon készült. A meglévő edzéskatalógust, eszköz-illesztést, felhasználói cache-t, program- és edzésazonosítókat, valamint a workout RPC tranzakcióját használtuk. A harmadik féltől származó `free-exercise-db` adatkatalógus és a FitnessTrack súlyprogressziója nem fedte le együtt a követelményeket. A beépített, forrásjelölt TalktoFit katalógus megmaradt. [free-exercise-db](https://github.com/yuhonas/free-exercise-db) · [FitnessTrack](https://github.com/Gman0909/FitnessTrack)

| Terület | Fájl vagy szerződés |
| --- | --- |
| Típusok és verziók | [contracts.ts](../packages/engine-core/src/gym/contracts.ts), [config.ts](../packages/engine-core/src/gym/config.ts) |
| Előzmény, volumen, progresszió és izomszint | [history.ts](../packages/engine-core/src/gym/history.ts), `getProgression`, `performanceTrend` |
| Tervező, validátor és csere | [planner.ts](../packages/engine-core/src/gym/planner.ts), `generateGymSession`, `generateGymWeek`, `validatePlan`, `rankSwapCandidates`, `evaluateCompletedWorkout` |
| Training és preferenciák | [StrengthSetup](../src/training/programs/StrengthSetup.tsx), [StrengthActive](../src/training/programs/StrengthActive.tsx), [GymEnginePreferences](../src/training/programs/GymEnginePreferences.tsx) |
| Kiszolgáló és offline napló | [workoutSessions.ts](../apps/backend/src/workoutSessions.ts), meglévő owner-scoped workout sync és műveleti nyugta |
| Migráció | [edzésterv-pillanatkép és RLS](../supabase/migrations/20261230125953_forth_gym_engine_revisions.sql), [explicit csere dózisvalidálása](../supabase/migrations/20261230130147_forth_gym_swap_dose_validation.sql), [Free edzés utáni rotáció](../supabase/migrations/20261230164406_forth_gym_free_replanned_rotation.sql), [második policy engedélyezése](../supabase/migrations/20261230165518_forth_gym_monitored_policy.sql) |
| Lab és replay | [lab.ts](../packages/engine-core/src/gym/lab.ts), [backend gate](../apps/backend/src/gymLab.ts), [felület](../src/training/programs/GymEngineLab.tsx) |
| Ellenőrzések | [Node tesztek](../tests/forthGymEngine.test.mjs), [Staging revízióteszt](../supabase/tests/forth_gym_engine_revision_test.sql), [Staging rotációs teszt](../supabase/tests/forth_gym_free_replanned_rotation_test.sql) |

A motorazonosító `gym-1.0.0`, a séma `1`, az alap policy `gym-policy-2`. A `gym-policy-1` és `gym-policy-1-compact` a Lab változatlanul elérhető összehasonlító konfigurációi. A táblázatba kerülő edzéspéldány a kezdő pillanatképet, a kiválasztott verziókat és a szerveroldali ujjlenyomatot őrzi. A százalékok, súlyok és céltartományok a specifikáció mérnöki kiinduló értékei.

## Követelménykövetés

A státusz a tényleges integrációt is figyelembe veszi. A tesztazonosítók a [Gym Engine tesztfájlban](../tests/forthGymEngine.test.mjs) találhatók.

| ID | Státusz | Ellenőrizhető viselkedés vagy fennmaradó eltérés |
| --- | --- | --- |
| Q01 | Kész | Mind a hat cél elérhető a Settings és a core felületen. |
| Q02 | Kész | Azonos súlyok, sorrendfüggetlen célhalmaz, üres célból general. |
| Q03 | Kész | Beállított szintből induló, saját naplóból számolt proxy. |
| Q04 | Kész | Az izmok külön állapotot és keretet kapnak, a szintlépéshez két heti értékelés kell. |
| Q05 | Kész | Több kiemelt izom, részhalmazra érvényes bónusz. |
| Q06 | Kész | 6–8 gyakorlat az elsődleges keresésben, validált részterv megengedett. |
| Q07 | Kész | 2–4 generált munkasorozat. |
| Q08 | Kész | Cél szerinti 5–20 ismétlés és tényleges tartományok. |
| Q09 | Kész | Közvetlen és közvetett súlyozás a kanonikus címkékből. |
| Q10 | Kész | Opcionális percérték, kemény időkorlát, a számítás nem kér napi perceket. |
| Q11 | Kész | Generált munkasorozatok, bemelegítés kizárva az actual mutatókból. |
| Q12 | Kész | Mindkét abs mód, saját blokk nem számít volumenbe. |
| Q13 | Kész | Gyakorlatonkénti soft géparány. |
| Q14 | Kész | A meglévő gym eszközlistája szűr, működik szabad súlyos esetben. |
| Q15 | Kész | Smith és kábel gépként számolódik. |
| Q16 | Kész | Kanonikus, többtermes előzmények. A gépskála-azonosító bekerül az edzés pillanatképébe. Gépi súlyprogresszióhoz mindkét terem igazolt, egyező skálája kell. |
| Q17 | Kész | Kedvenc és kerülendő gyakorlatok a meglévő user-scoped beállításokban. |
| Q18 | Kész | Explicit csere és meglévő gyakorlatléptetés. |
| Q19 | Kész | A legutóbbi, egymást követő alkalmakból számolt rutinkor alapján 28 nap után fér bele legfeljebb egy, a rutin legfeljebb 20%-át érintő újdonság. A motor az aktuális eszközöket és a kedvencek megőrzését is ellenőrzi. |
| Q20 | Kész | Teljes összevethető munkasorozatok és ismert eszközlépcső szükséges. |
| Q21 | Kész | Az új motor nem olvas RIR-t. |
| Q22 | Kész | Ismeretlen kezdősúly esetén üres kalibrációs érték. |
| Q23 | Kész | Két külön héten négy friss, teljesen mért, azonos feltételek mellett elvégzett, cél alatti edzésnél a következő generált terv sorozatkerete eggyel csökkenhet. Más platónál HOLD. |
| Q24 | Kész | Legfeljebb hétnapos könnyítés két érintett gyakorlat vagy ugyanazon gyakorlat következő heti, újabb adattal igazolt romlása alapján. |
| Q25 | Kész | Módfüggetlen, megfigyelt actual normalizálás. |
| Q26 | Kész | Igazolt Free átfedésnél az AI Assisted következő, érintetlen generált programnapja csökkentett sorozatcéllal indulhat. A módosítás saját revízióban, naplórevíziónként egyszer kerül mentésre. A Guided, pinned és megkezdett napok védettek. |
| Q27 | Kész | Deduplikált Free választások és tudatos cserék adnak preferenciajelet. |
| Q28 | Kész | A Trainingből tényleges teljesítés üres mérőmezőkkel is rögzíthető. A revízióban az ismeretlen eredmény `null`, a sorozat izomdózisként felhasználható, teljesítményre nem szolgál bizonyítékul. |
| Q29 | Kész | Katalogizált izom, mozgásminta, elérhető eszköz, cél, preferencia és napló számít. |
| Q30 | Kész | Az egyetlen küszöböt elérő első hely kap Recommended jelzést. |
| Q31 | Kész | Az explicit alternatíva rep- és sorozatcélja a naplóhoz menthető. |
| Q32 | Kész | A 3/6 ismétlésből szabályos jelöltnél explicit felületi jóváhagyás vagy elutasítás menthető. |
| Q33 | Kész | A gym core bemenetében nincs regenerációs modell. |
| Q34 | Kész | A gym core nem kapcsolódik Intervals.icu-hoz. |
| Q35 | Kész | Önálló gym határ. |
| Q36 | Kész | Néptánc és más sport adata irreleváns a gym tervezőjében. |
| Q37 | Kész | A gym flow nem kapott fájdalommezőt. |
| Q38 | Kész | Négy meglévő mód, közös actual feldolgozás. |
| Q39 | Kész | A kezdés után lefagyasztott terv. Explicit művelet módosíthatja a jövőbeli szetteket. |
| Q40 | Kész | A jóváhagyott Guided rotáció megmarad. |
| Q41 | Kész | Az új motor nem generál Together tervet. |
| Q42 | Kész | Az új motor nem rangsorol Together tagokat. |
| Q43 | Kész | Az új motor nem adaptál Together eseményeket. |
| Q44 | Kész | Tiszta determinisztikus core és korlátos beam keresés, külső AI alapértelmezetten kikapcsolva. |
| Q45 | Kész | Belső okok a mérnöki kimenetben, a Training az edzést és használható állapotot mutatja. |
| Q46 | Kész | Független eszköz-, izom-, dózis-, egyediség-, idő- és volumenvizsgálat, mozgásmintánkénti számolással és a tényleges legnagyobb redundancia rögzítésével. |
| Q47 | Kész a kódban | Staging-owner és feature flag szükséges. Szintetikus 1–90 nap, háttérszál, JSON export és visszajátszás, külön teremváltási, átrendezési és eltérő izomcsoportot érintő Free forgatókönyvekkel. |
| Q48 | Részben | Verziózott pillanatkép, fixture-replay és két policy összevetése. A Training programelőzményekből régebbi tervet új verzióként lehet visszaállítani. A teljes korábbi élő input visszajátszása nyitott. |
| Q49 | Kész | Offline számítás a meglévő cache-ből, a hálózati művelet meglévő idempotens sorba kerül. |
| Q50 | Kész | Progressziót igazolt teljesítmény, dózis, idő, megvalósíthatóság és ritka változatosság korlátozza. |

## Lab futtatás és ellenőrzések

A [Staging Engine Lab](https://forth-gym-engine-staging.forth-9bt.pages.dev/internal/gym-engine) Staging-tulajdonosi bejelentkezést kér. A Scenario mező elfogad paramétereket vagy egy korábban exportált fixture-t. A Run simulation gomb jelzi, hogy a fixture két kimenete egyezik-e. Az A/B különbségek tartalmazzák a státuszt, a gyakorlatokat a dózisukkal és a számított volument.

Paraméterregiszter: N_input 18, N_tunable 52, N_derived 13, N_output 5, N_decision 82, N_total 88.

A `pnpm build` és a teljes `pnpm test` sikeres, 152 teszttel. Chrome-ban szintetikus adatokkal 320, 430 és 1280 CSS-pixel szélességen ellenőriztem a Traininget, az edzésnaplót és a Lab visszajátszását. A közzétett Stagingen bejelentkezve a programterv sikeresen elkészült a Review and edit draft lépésig. A Staging-tulajdonosi Lab-futtatáshoz külön jogosultság kell.

| Szintetikus futás | Elvégzett edzés | Vizsgált megoldáscsomópont |
| --- | ---: | ---: |
| Egy edzés | 1 | 8100 |
| 30 nap | 13 | 31575 |
| 90 nap | 39 | 95049 |

A három fixture, az egynapos A/B futás és a visszajátszási próbák összesen 6,47 másodpercet vettek igénybe a helyi Node-tesztben. A Staging adatbázisban a revíziós, izolációs és Swap próba 10 ellenőrzése, illetve a Free-újratervezés és a hiányos mérés 12 ellenőrzése sikeres volt. A két SQL-próba visszagörgeti a szintetikus adatokat.

## Kiadás és visszaállítás

- A Staging kiadás saját Preview ágon fut, a FORTH Staging Supabase-projekttel. Az Engine Lab útvonala `/internal/gym-engine`. A Lab futtatása jogosult Staging tulajdonosi munkamenethez kötött. A `FORTH_ENGINE_LAB_ENABLED` csak Preview változó, a kiszolgáló éles címen külön is tilt.
- A `VITE_FORTH_GYM_POLICY=gym-policy-1` egy kompatibilis buildben az előző policy-t választja. A `VITE_FORTH_GYM_ENGINE=false` építési változóval a korábbi Training generátor fut. A visszaállításhoz olyan build szükséges, amely az üres méréssel rögzített sorozatokat is be tudja olvasni.
- A normál edzés új létrehozási útvonala ugyanazt a workout RPC-t használja. A Lab sem edzést, sem naptárt, sem felhasználói állapotot nem ír.

A nyitott részfeladatok és a hitelesített Staging felületi ellenőrzés a teljes éles kiadás feltételei.
