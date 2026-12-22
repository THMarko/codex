# FORTH adatbázis

A migrációk PostgreSQL 17-re készültek. Az Intervals.icu-adatok, a jóváhagyott terv és a kézzel rögzített dashboard-adatok a Supabase-ban tárolódnak.

## Dashboard-szinkron

A szinkron a kézi és ütemezett edzéseket, naplójegyzeteket, korábban jóváhagyott böngészős terveket, eseményeket, néptáncrendet, szokásokat és teljesítéseket, vitaminokat, emlékeztetőket, testsúlyméréseket, edzésprofilt és célokat kezeli. A típusos adatbázistáblák a velük kompatibilis rekordokat is megkapják. A szinkronnapló megtartja a böngészős rekordok eredeti formátumát, így a régi tervstruktúrák és a típusos mezőkbe nem illeszkedő értékek is helyreállíthatók.

Az első bejelentkezéskor a böngésző az eredeti rekordkulcsokkal küldi fel a helyi adatokat, és megőrzi a forrást. Ezt minden olyan régi böngészőben érdemes megtenni, amelyben korábban adatot rögzítettek. Az ismételt feltöltés nem hoz létre másolatot és nem hozza vissza a később törölt rekordot. Az offline módosítások az adott fiók függő sorába kerülnek, és a következő elérhető kapcsolatnál automatikusan feltöltődnek.

Párhuzamos szerkesztésnél a rendszer egyesíti a külön mezők változásait. Ha ugyanazt a mezőt két eszköz módosítja, a később beérkezett módosítás jelenik meg. Törlés és elavult szerkesztés ütközésekor a törlés érvényesül. Az ütköző és ismételt kérések eredeti tartalmát a fiókhoz kötött fogadási napló őrzi meg.

## Helyi futtatás

Szükséges a Supabase CLI v3 és egy futó Docker-környezet. A projekt gyökeréből indíts új helyi Supabase-környezetet. [Supabase helyi fejlesztés](https://supabase.com/docs/guides/local-development)

```sh
supabase start
supabase migration up
supabase test db
```

A helyi Studio a `http://localhost:54323` címen érhető el. Az **Authentication → Users** oldalon hozz létre egy visszaigazolt tesztfiókot e-maillel és legalább 12 karakteres jelszóval. Az Auth-felhasználó UUID-je a backend `FORTH_OWNER_USER_ID` beállítása. Hosted projekt esetén az e-mailes belépést, a regisztráció tiltását és az éles Site URL-t az Auth Dashboardban állítsd be. A migrációk az adatbázis-sémát alkalmazzák. [Supabase jelszavas belépés](https://supabase.com/docs/guides/auth/passwords) · [Auth átirányítási URL-ek](https://supabase.com/docs/guides/auth/redirect-urls)

## Jogosultságok és forrásadatok

- A nyilvános táblákon az `authenticated` szerep a saját sorokat olvashatja. A dashboard-szinkron függvényei a bejelentkezett felhasználó tokenjével érik el a fiókhoz kötött szinkronnaplót. Az Intervals-import, a terv publikálása és az export szolgáltatói szereppel fut. [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)
- Az Intervals.icu API-kulcs kizárólag a backend secret store-jában van. A táblában az integráció állapota, az exportengedély és a szinkron időbélyege szerepel. A saját tesztfiók kulcsát használd a szerver konfigurálásához.
- Az import 90 naposnál nem hosszabb, fél-nyitott dátumtartományt fogad. A lease felhasználónként egyetlen aktív szinkront enged. A tárolás forrásazonosító szerint idempotens. Az importált és ténylegesen mért adatot a forrás és a mértékegység jelöli. Az API üres listája megőrzi a korábbi méréseket. Az esetleg csak forráskorlátozással megjelenő napok a coverage rekordban szerepelnek.
- A kezdeti terv publikálása ellenőrzi a bemeneti szinkron időbélyegét, és egy tranzakcióban menti a revíziót és az edzéseit. Az export aktív, publikált revízió ütemezett kültéri futásaira fut opt-in után. Az export-visszaigazoláshoz minden lefoglalt edzéshez pontosan egy saját külső azonosító tartozik.

A sikeres első szinkron után egy explicit opt-in adható a Supabase SQL Editorban. A helyőrző helyére az Auth-felhasználó UUID-jét írd.

```sql
update public.integration_accounts
set export_enabled = true
where provider = 'intervals_icu' and user_id = '<AUTH_USER_UUID>';
```

Az engedély ugyanitt vonható vissza `export_enabled = false` értékkel.

A `supabase/tests/forth_db_test.sql` izolált tranzakcióban teszteli a szerepköröket, a felhasználók elválasztását, az import adatintegritását és az export visszaigazolásait. A tesztfiókok és a tesztadatok a tranzakció végén visszagördülnek. [Supabase adatbázistesztek](https://supabase.com/docs/guides/database/testing)
