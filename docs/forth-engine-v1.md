# FORTH Engine – kéthetes tervjavaslat

## Hatókör

Az első verzió a következő 14 helyi naptári napra készít javaslatot, a holnapi nappal kezdve. A javasolt bejegyzésben megadja a dátumot, a sporttípust, a kapcsolódó célokat és a döntés rövid indokát. Az elérhető perceket időkeretként veszi figyelembe. Az edzés pontos időtartama, intenzitása, céltempója és felépítése későbbi tervezési döntés.

## Bemenetek

| Adat | Szerep a tervezésben |
| --- | --- |
| Sportcélok | Sporttípus és High, Medium vagy Low prioritás. Az azonos sporthoz tartozó célok közös helyeket kapnak, a legmagasabb prioritásuk szerint. A javaslatból minden érintett cél visszakereshető. |
| Training setup | A kiválasztott hétköznapok és a hozzájuk mentett percek adják a lehetséges edzésnapokat. A szabadon megadott tervezési megjegyzés látható az előnézetben, hogy a felhasználó jóváhagyáskor figyelembe vehesse. |
| Eszközök és helyszínek | Beltéri úszáshoz uszoda, szobakerékpáros edzéshez szobakerékpár jelölése szükséges. Az erőnléti és mobilitási cél helyet kaphat felszerelés nélkül is. A konkrét gyakorlatok kiválasztása későbbi szabály. |
| Naptár | Személyes program, néptánc és a már rögzített edzések. A néptánc pontos dátumait és heti alapbeállításait ugyanaz a szabály oldja fel, amelyet a naptár használ. |

Minden bemenet a FORTH-ban már megadott adatokból érkezik. A javaslat készítéséhez elég a korábban megadott edzésbeállítás és legalább egy sportcél. Hiányzó adat esetén a felület megmutatja, melyik beállítást kell pótolni.

## A napok kiválasztása

1. Az Engine végigveszi a 14 napot helyi dátumok szerint. A megjelölt és pozitív percértékkel rendelkező napok a jelöltek.
2. A foglalt napokat félreteszi. Foglalt az a nap, amelyen személyes program, néptánc, tervezett vagy rögzített edzés, illetve a felhasználó által kihagyottnak jelölt edzés szerepel. Ezeket a bejegyzéseket a javaslat megmutathatja a döntés magyarázatában.
3. A jelöltek közül először olyan napot választ, amely közvetlenül nem szomszédos néptáncos nappal. Ha ilyen napok elfogytak, választhat közeli napot is, és ezt külön jelzi a javaslatban. A néptánc előtti és utáni nap megítéléséhez a 14 nap szélein a közvetlen szomszédos dátumot is ellenőrzi.
4. Azonos feltételeknél a két hétnapos blokk közül azt részesíti előnyben, amelyben kevesebb tervezett és javasolt alkalom van. Ezt követi a nagyobb rendelkezésre álló időkeret, végül a korábbi dátum.
5. Naponta legfeljebb egy új edzést javasol. Két egymás utáni napra nem tesz két új edzést. Ez az első verzió tervezési szabálya, amely a már meglévő edzések áthelyezése nélkül hagy szabad helyet a tervben. A meglévő alkalmak közvetlen szomszédsága látszik az előnézetben.

## A sporttípusok elosztása

- Az azonos sporthoz tartozó célok közös prioritási súlya High esetén 3, Medium esetén 2, Low esetén 1. A súlyok az elérhető helyek elosztási arányait adják.
- A kiválasztott dátumokat időrendben tölti fel. Minden lépésben azt az alkalmas sportot választja, amelynél a már tervezett és újonnan kiosztott alkalmak számának és a prioritási súlynak az aránya a legalacsonyabb a 14 napos időablakban. Egyezéskor a magasabb prioritás, majd a sporttípus rögzített sorrendje dönt.
- A néptánccélhoz a naptárban már szereplő néptáncalkalmakat rendeli. Ha nincs ilyen alkalom, azt jelzi a felhasználónak.
- Ha egy célhoz nem kerül alkalom, a javaslat megadja az okot. Például hiányzik a szükséges helyszín, elfogytak a szabad napok, vagy a rendelkezésre álló helyeket más célok kapták. Részleges terv is jóváhagyható.

**Példa.** Egy magas prioritású futócél és egy közepes erőnléti cél mellett, ha a 14 napban már szerepel két futás és nincs erőnléti alkalom, az első új helyet az erőnléti cél kapja. Az új alkalom dátumát a naptári szabályok választják ki.

## Előnézet és jóváhagyás

- Az előnézet időrendben mutatja a javasolt napot, a sporttípust, a mentett időkeretet és az indokot. Külön sorolja a hely nélkül maradt célokat.
- Azonos bemenet és helyi kezdőnap azonos javaslatot ad. Az Engine a bemeneti adatokat a javaslattal együtt rögzíti az ellenőrzéshez.
- A jóváhagyás előtt az alkalmazás újra beolvassa a tervezéshez használt adatokat. Ha közben megváltozott a cél, az elérhetőség vagy a naptári foglaltság, friss javaslatot készít és új jóváhagyást kér. A felhasználó elvetheti az előnézetet.
- Az elfogadott javaslatot egy mentési művelet írja be tervezett edzésként a naptárba. A mentést a javaslat azonosítójához kell kötni, hogy ismételt jóváhagyáskor ne jöjjön létre másolat. Ha a mentés hibázik, a teljes csomag újrapróbálható részleges mentés nélkül.

## Elfogadási példák

| Helyzet | Elvárt eredmény |
| --- | --- |
| Egy elérhető napon néptánc, másikon személyes program van | Az Engine egyik napra sem tesz edzést, és az előnézetben látszik a foglaltság. |
| Az egyetlen használható nap egy néptáncalkalom szomszédja | A nap felajánlható, a szomszédos néptánc külön látszik. |
| Két különböző futócél van beállítva | A futás egyszer szerepel egy választott napon, és mindkét cél kapcsolódik hozzá. |
| Beltéri úszás a cél, uszoda nincs megadva | Az előnézet jelzi a hiányzó hozzáférést. Más, alkalmas célokhoz készülhet javaslat. |
| A hétfői időkeret 30 perc, a szerdai 45 perc, és a többi választási feltétel azonos | A szerda előnyt élvez. A 45 perc az elérhető ablak felső határaként jelenik meg. |
| Új személyes program kerül a naptárba a javaslat megnyitása után | A korábbi javaslat helyett új előnézet készül jóváhagyásra. |
| Naptári évváltás, azonos bemenettel kétszer generálva | A dátumok sorrendje helyes, és a két javaslat tartalma azonos. |
