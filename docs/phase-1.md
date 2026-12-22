# FORTH – fejlesztési alap és éles próba

## Az első fázis működő folyamatai

- A bejelentkezett tulajdonos a Training felületen a meglévő célokhoz és időkeretekhez megadja a megszokott edzéseit. Az Engine 2.0 szerveroldalon kéthetes javaslatot készít a naptári foglalásokkal és a rendelkezésre álló aktivitás-összesítőkkel. A néptánc előtti napon nincs tervezett futás. Az első tervhez explicit jóváhagyás kell. A szerver újraértékeli a bemenetet, a tranzakció ellenőrzi a friss import állapotát. Az elfogadott edzések a Training, Today és Calendar felületen olvashatók.
- A profilban a **Sync now** alapértelmezésben az elmúlt év aktivitásait és wellnessadatait kéri le. Az import együtt menti a két eredményt, a duplikátum- és hibaleltárt, valamint a lekérés lefedettségét. A szolgáltatói azonosító ismételt importja a meglévő rekordot frissíti. A bizonytalan keresztforrás-egyezések kezelését a tervező adatminőségi szabályai végzik. A Calendar az importált edzéseket, a Progress a rendelkezésre álló importált és kézi súlyméréseket mutatja.
- Az export külön szerver- és tulajdonosi engedélyt igényel. Csak az aktív, jóváhagyott revízió jövőbeli kültéri futóedzéseit küldi az Intervals.icu naptárába, stabil külső azonosítóval. Újrapróbáláskor ugyanazt a külső azonosítót használja. [Intervals.icu exportleírás](https://forum.intervals.icu/t/uploading-planned-workouts-to-intervals-icu/63624)
- A PWA telepíthető alkalmazáshéjra készült. Az előzőleg betöltött statikus felület megnyitható kapcsolat nélkül. A nyitva maradt hitelesített munkamenet a memóriában lévő tervet és az eszközön tárolt naplót továbbra is megjeleníti. Offline újranyitás után a privát felület online munkamenet-ellenőrzést igényel. A service worker csak buildelt fájlokat gyorsítótáraz.

## Referenciák és megvalósítási döntések

A Product Master Plan v1.0, a System Architecture v1.0, a Complete Specification v1.0 és az Engine 1.0 tervezési jegyzetei adják a termék hátterét. Futástervezésnél az Engine 2.0 az irányadó. A Complete Specification adja a naptár pontos eseményszíneit és az OLED felület alapszíneit. A meglévő React Dashboard elrendezése az első fázis felületi alapja.

Az első fázis HTTP-rétege Cloudflare Pages Functions alatt fut, így a munkamenet és a privát API azonos eredetű. Az üzleti logika külön TypeScript-modul, a tárolás és a tranzakciók Supabase PostgreSQL-ben futnak. A System Architecture v1.0 a szerverfunkciókhoz Supabase Edge Functions környezetet tervez. A végleges éles futtatási helyhez a valós fiókkal mért CPU-terhelést is ellenőrizni kell.

A megadott `THMarko/codex` repository jelenleg nyilvános. A commitolt projektfájlok forráskódot, sémát és szintetikus tesztadatokat tartalmaznak. A saját mérési adatok és a titkok helye a privát Supabase-projekt, illetve a szerver beállításai. Az eredeti termékdokumentumok az elérhető helyi példányokból szolgálnak referenciaként.

## Helyi teljes környezet

1. A [Supabase útmutató](../supabase/README.md) szerint indíts PostgreSQL 17-es helyi Supabase-t, futtasd a migrációkat és hozd létre a visszaigazolt tulajdonosi fiókot. A tiszta helyi stackhez Docker és Supabase CLI szükséges.
2. Másold a `.dev.vars.example` fájlt `.dev.vars` néven a gyökérbe. Helyi Supabase esetén a `SUPABASE_URL` értéke `http://127.0.0.1:54321`. A `supabase status` által mutatott publishable és titkos kulcsokat a megfelelő sorokba írd. Legacy helyi `anon` és `service_role` kulcs is használható. A `FORTH_OWNER_USER_ID` az Auth-felhasználó UUID-je. Hangold össze az időzónát a naptár és a Supabase-profil időzónájával.
3. Az Intervals.icu weboldalon a **Settings → Developer Settings** alatt hozd létre a saját API-kulcsot, majd a szerveroldali `.dev.vars` fájlban állítsd be az `INTERVALS_API_KEY` értékét. Import előtt az export kapuját hagyd kikapcsolva. [Személyes API-hozzáférés](https://forum.intervals.icu/t/api-access-to-intervals-icu/609/1)
4. Futtasd a `pnpm build`, majd a `pnpm dlx wrangler pages dev dist --port 8788` parancsot a gyökérből. Nyisd meg a Wrangler által kiírt localhost címet, jelentkezz be a tulajdonossal, majd futtasd a **Profile → Sync now** műveletet először egy rövid, ismert tartományra. [Pages helyi fejlesztés](https://developers.cloudflare.com/pages/functions/local-development/)

A kulcsok helye a `.dev.vars` vagy a Cloudflare secret store. A `.dev.vars` ki van zárva a Gitből. A böngészőben a munkamenet `HttpOnly`, `Secure`, `SameSite=Strict` cookie-kat használ. Az írási végpontok ellenőrzik a kérések eredetét és a Supabase által igazolt tulajdonosi azonosítót. A szerver válaszai tiltják a gyorsítótárazást. [Supabase kulcstípusok](https://supabase.com/docs/guides/api/api-keys)

## Cloudflare Pages előnézet

1. Kapcsold össze a Pages projektet a `THMarko/codex` repositoryval. Repo gyökér, build parancs `pnpm build`, kimenet `dist`, buildváltozó `NODE_VERSION=24.24.0` és `PNPM_VERSION=11.25.0`. A Pages a gyökérben lévő `functions/` mappából építi az API-t. Az `_routes.json` szerint csak az `/api/*` futtat függvényt. [Pages build környezet](https://developers.cloudflare.com/pages/configuration/build-image/) · [Pages Functions routing](https://developers.cloudflare.com/pages/functions/routing/)
2. Készíts külön Supabase tesztprojektet a díjmentes csomagban. Supabase CLI v3-mal előnézethez futtasd a `supabase db push --remote=PROJECT_REF --dry-run` parancsot a tényleges projektazonosítóval, majd alkalmazáshoz a `supabase db push --remote=PROJECT_REF` parancsot. A dashboardban kapcsold ki a nyílt és az anonim regisztrációt, engedélyezd az e-mailes belépést és állítsd be a Pages címet Site URL-ként. Hozd létre a visszaigazolt tulajdonosi fiókot az Auth felületén. [Supabase CLI migráció](https://supabase.com/docs/reference/cli/supabase-db-push)
3. A Cloudflare **Settings → Variables and Secrets** előnézeti környezetében add meg a `.dev.vars.example` változóit. A `SUPABASE_SERVER_KEY` és `INTERVALS_API_KEY` értékeit **Secret** típusban add hozzá. A saját adatok próbájához kizárólag az általad ellenőrzött előnézeti környezetet használd. [Pages secret beállítása](https://developers.cloudflare.com/pages/functions/bindings/#secrets)
4. Ellenőrizd az előnézeti bejelentkezést, a rövid importot, a kéthetes terv jóváhagyását és az API válaszidejét. A díjmentes Cloudflare Functions CPU-korlátja 10 ms kéréseként. A valódi edge-futtatás terhelésmérése a publikálás feltétele. Ellenőrizd a PWA telepítését és az offline héjat iPhone-on és asztali böngészőben is. [Cloudflare Workers korlátok](https://developers.cloudflare.com/workers/platform/limits/)

## Intervals.icu elfogadási próba

Az olvasási próba az API-kulcsot a `.dev.vars` fájlból használja. A parancs a kért időszakot és összesített adatminőséget ír ki. A végdátum kizáró.

```sh
pnpm intervals:check 2026-12-01 2026-12-22
```

Próbáld ki egy ismert, régebbi időszakra is, majd vesd össze a kapott aktivitások és wellnessmezők elérhetőségét a saját Intervals.icu fiókoddal. A Stravából érkező aktivitások API-lefedettsége korlátozott lehet. Az üres eredmény csak az adott lekérés eredményét igazolja. [Intervals.icu API-szerződés](https://intervals.icu/api/v1/docs) · [Aktivitásforrások és API-hatókör](https://forum.intervals.icu/t/api-access-to-intervals-icu/609/1)

Az első írási próbához tulajdonosi tesztfiókot és egy jövőbeli futóedzéses tesztrevíziót használj. A sikeres tesztimport után add meg az [adatbázis exportengedélyét](../supabase/README.md) és állítsd az `INTERVALS_EXPORT_ENABLED` értékét `true` értékre a tesztkörnyezetben. A **Training → Send approved runs to Intervals.icu** gombbal ellenőrizd a naptárban a dátumot, címet és szakaszokat. Azonos külső azonosítójú próbát staging fiókon ellenőrizz a szolgáltatói visszaolvasással. A Huawei Health vagy a GT 2 felé történő továbbítás külön eszközpróba.

## Ellenőrzés és további fejlesztés

- A `pnpm test` 65 ellenőrzése szintetikus válaszokkal futtatja az Engine, adapter, hitelesítés, adatminőség, jóváhagyás, export és service worker tesztjeit. A `pnpm build` elkészíti a PWA-csomagot és ellenőrzi a TypeScriptet. A Pages Functions csomag fordítását Wrangler 4.176.0-val is ellenőriztük.
- Az öt migráció és a 51 pgTAP-ellenőrzés PostgreSQL 17.5-ön futott, beágyazott PostgreSQL-ben, helyettesített Supabase Auth metaadatokkal. A teljes helyi Supabase Auth és REST átjáró ellenőrzéséhez a `supabase test db` és a fenti bejelentkezési próba szükséges.
- A Graphify csatlakozik a GitHub-repositoryhoz. Az első ellenőrzés a `83febbe` commit README-indexét látta. Az indexelt commit és az új kód kapcsolatát a Graphify `graph_stats` és `query_graph` műveleteivel lehet ellenőrizni.
- Az első szerveres tervezés a felhasználó által megerősített rutinnal és jóváhagyással működik. Az edge futtatás korlátozott keresést használ. A megtalált edzések ugyanazon Engine 2.0 naptári és terhelési ellenőrzéseken mennek át. A meglévő böngészős napló és tervek továbbra is eszközön tároltak. A történeti stream- és fájlimport, automatikus nyitáskori szinkron, wellness alapú akut guard, revíziók váltása, offline írási sor, automatikus adaptáció és az éles szolgáltatói körút a következő fejlesztési lépések.
