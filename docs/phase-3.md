# FORTH – 3. fázis · Információs architektúra

## Elsődleges felületek

| Felület | Elsődleges szerep | Részletek és gyorsműveletek |
|---|---|---|
| Today | Heti aktivitás, aktuális súly, következő edzés és napi teendők. | A Log workout azonnal megnyitja az űrlapot. Ugyanazt a sportválasztót és mentési útvonalat használja a Calendar. A kipipált szokások lenyithatók és korrigálhatók. |
| Calendar | Tervezett, teljesített és korábbi edzések, személyes programok és néptánc. | A nap edzéslistája a meglevő részletekhez és szerkesztéshez vezet. A szokások összesítője az adott napi Lifestyle nézetre mutat. |
| Training | Célok, edzésbeállítás, jóváhagyás és a jóváhagyott terv összefoglalója. | A dátum szerinti jóváhagyott edzéslista a Calendarban érhető el. Az új terv bemeneti űrlapja akkor nyitható ki, ha van megfelelő sportcél. Tervjóváhagyás csak a ténylegesen jóváhagyható előnézetben jelenik meg. |
| Progress | Edzésvolumen, szokáskonzisztencia és testösszetétel. | A mérhető edzések időt és távolságot adnak a heti összesítéshez. A sport szerinti Scheduled, Completed és Skipped bontás továbbra is kinyitható. A szokások napi mátrixa a Lifestyle-ban nyílik meg. |
| Lifestyle | Szokás- és vitaminkezelés, dátum szerinti teljesítés és szokáselőzmény. | Ha van tételes vitaminlista, a mai bevétel ott kezelhető. Az általános, korábbi Supplements szokás check-injei továbbra is megvannak a történetben. |
| Settings | Fiók és integrációs szinkronállapot. | A Journal naptárnézete a helyi mentési státuszt is mutatja. A globális lábléc csak hiba esetén jelenik meg a többi nézeten. |

## Interakciós döntések

A Calendar, a Progress és a Lifestyle külön tartja a kiválasztott napját ugyanabban a munkamenetben. Egy célzott gyorsművelet beállítja a céloldal dátumát, a normál fülváltás megőrzi a korábbi dátumot. A Today megmarad a kezdő nézetnek.

A heti kezdőoldali aktivitásgrafikon csak meglévő bejegyzésből rajzolódik ki. A Progress nem duplikálja ezt a grafikont. Az edzésvolumen összegzése külön jelzi a mozgási időt, a távolságot és a részleges lefedettséget. A testsúly csempéje megkülönbözteti az adatbetöltést, a hiányzó mérést és a szolgáltatói hibát. A kézi rögzítés elérhető marad.

A változás a felületi komponensekre és a nézetek közötti adatátadásra korlátozódik. Az edzéssorok, szokások, vitaminok, kézi mérések, Supabase-jogosultságok és az Intervals.icu exportengedélye a meglévő adatmodellben maradnak. A 4. fázis napi fókusza és a későbbi hosszú távú analitika saját jóváhagyással következik.


## Ellenőrzés

A 82 automatizált teszt, a TypeScript-ellenőrzés és a Vite production build sikeres. A Chromium-próba 320, 375, 390, 430 és 1280 px szélességen ellenőrizte a közvetlen edzésrögzítést, a szokások és vitaminok felületét, a sportbontást, a dátumok külön kezelését és a Calendar gyorshivatkozásait. Külön próba ellenőrizte az üres aktivitásnézetet és a hiányzó bemenethez tartozó jóváhagyási állapotot.
