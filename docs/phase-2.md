# FORTH – 2. fázis · Adatarchitektúra és szinkronizáció

A jóváhagyott 2. fázis az Intervals.icu adatútvonalaira, az offline indításra, az edzésnaptár-egyeztetésre és a testsúlyra terjed ki.

## Adatútvonalak

| Művelet | Viselkedés |
|---|---|
| Első import | A sportoló gördülő éves előzménye. Egy aktivitáslista és egy wellnesslista, normalizált adatokkal, stabil forrásazonosítókkal és adatbázis-lease-szel. |
| Háttérfrissítés | Az app hitelesített nyitásakor és láthatóvá válásakor indul. A szerver 15 percenként enged automatikus importot. A sikeres éves lefedettség után 14 napos átfedésű tartomány fut, hetente az éves ablak egyeztethető. Kézi frissítés és kijelölt dátumtartomány elérhető. |
| Törlés és hibás válasz | Az összegzés hiánya csak ellenőrzési jel. Érvényes import és az adott forrásazonosító közvetlen 404-es válasza után a forrás törölt jelzőt kap, a kanonikus rekord és előzménye megmarad. Korlátozott vagy hibás válaszból nem képződik ilyen jelző. Egy import legfeljebb nyolc egyedi ellenőrzést végez. |
| Adatrészletek | A Naptár edzésrészlete a szerverről kérheti a mért idősorokat és intervallumokat. Az új, streammel rendelkező legfrissebb edzésből egyet az import után előtölthet. A cache csak szerverjogosultsággal érhető el, edzésverzióra kötött. A meglevő összesítés offline elérhető. |
| Testsúly | A napi importált érték elsőbbséget kap a napi trendben. Azonos napi és azonos értékű kézi/importált mérés egy sorban, két forrásmegjelöléssel jelenik meg. A kézi rekord megmarad és szerkeszthető. A testsúly, testzsír, lépések és más ismert mezők csak valódi, érvényes értékből készülnek. A testzsírgrafikon mért adat esetén jelenik meg. |
| Tervezett edzések | Jóváhagyás és felhasználó által jóváhagyott naptármódosítás tartós exportfeladatot hoz létre. A supported sportok és lépések a meglévő Intervals.icu workout fordítót használják. Az azonosító egy edzés életciklusán át megmarad. A törlés kizárólag FORTH-hoz rendelt szolgáltatói eseményre fut. |
| Párosítás | A megbízható upstream event-azonosító, sport, dátum, mért idő és táv alapján a FORTH a jelenlegi Engine-elemzővel választ. A bizonytalan jelölt kézzel javítható. A leválasztás megmarad, így a következő import nem kapcsolja össze újra ugyanazt a párt. |
| Hibakezelés | A provider 429 Retry-After értéke és az adatbázis-lease korlátozza a párhuzamos exportot. Az outbox exponenciális visszalépéssel, stabil külső kulccsal próbál újra. A végleges exporthibák darabszáma a Settings felületen jelenik meg. |

Bejelentkezés után a már ismert böngésző a fiókhoz tartozó cache-t megjelenítheti, amíg a munkamenet ellenőrzése fut. Az API minden privát adatkérésnél érvényes munkamenetet kér. Kijelentkezés eltávolítja az offline fiókjelölőt. Mobilon a lap tetejéről indított lefelé húzás frissítést kér, a normál görgetés és az alsó sáv vízszintes gesztusa megmarad.

## Naptárszinkron engedélyezése

A Cloudflare környezeti engedély és a tulajdonos saját **Sync approved workouts to Intervals.icu** kapcsolója külön kapu. A kapcsoló az alkalmazás profilablakában, a Synchronization alatt jelenik meg, ha a szerver támogatja. Bekapcsolásakor és a következő munkamenetekben a FORTH saját jóváhagyott edzései automatikusan szinkronizálódnak. A kapcsoló kikapcsolása megállítja az új küldéseket, a már létrejött események az Intervals.icu naptárában maradnak. Tervezett külső edzéseket csak a FORTH saját azonosítóhoz kapcsolt esetben vizsgál az adapter.

A migráció a verziózott tervet és outboxot használja. A streamcache és a leválasztási szabályok új, szerverprivát, RLS-es táblák. A korábbi export végpontja megmarad a régi kliensekhez. A Huawei Health és Watch GT2 átvitel az egyedi szolgáltatói fiók, eszköz és elérhető firmware függvénye. A FORTH→Intervals.icu út önállóan működik, a Huawei átvitel nincs éles eszközteszttel igazolva. [Intervals.icu API](https://intervals.icu/api/v1/docs) · [Huawei-integráció](https://forum.intervals.icu/t/huawei-support-available/120529)

## Elfogadási esetek és nyitott határok

- A helyi SQL-teszt ellenőrzi az új adatbázis-jogosultságot, a tulajdonos szerinti cache-t, a megőrző törlésjelölést, a korábbi súlyérték védelmét, a reprodukálható tervmódosítást, egy közben érkező új tervváltozat sorba állítását és a párosítás visszavonását.
- A backendteszt lefedi az éves és átfedő időszakot, a friss időszak újralekérésének elhagyását, a provider megerősítéssel végzett törlésjelölést és az idegen távoli esemény védelmét. A TS ellenőrzés és a production build a szokásos release-próba része.
- A háttérművelet hitelesített FORTH használat közben fut. Csukott alkalmazás mellett nincs külön cron vagy szolgáltatói webhook. Az outbox újabb apphasználatkor folytatódik.
- A közvetlen szolgáltatói stream és a tényleges távoli naptárírás az éles tulajdonos-fiókon külön ellenőrizendő. A tesztek szintetikus provider-válaszokat használnak, az éles adatok számai az 1. fázis jelentésében vannak. Az automatikus párosítás egy elvégzett aktivitást kapcsol egy tervezett edzéshez. Az összetett, több felvételből összeálló teljesítések részletes értékelése, a terhelési analitika és a regenerációs tervadaptáció későbbi Engine-feladat.
- A nyers stream a szervercache-ben marad. Az offline megjelenítés a már mentett aktivitás- és wellness-összesítésre vonatkozik. A részletes interaktív grafikon és térkép külön analitikai fázis feladata.
