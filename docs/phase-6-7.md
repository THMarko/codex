# FORTH – 6–7. fázis · Edzéstervezés és edzéselemzés

## Training

A Training az aktív edzésblokk következő hét napjára megmutatja az ütemezett edzéseket és a megadott időtartományt. Az eltelt hét összesítése az ismert edzéseket és a mért mozgási időt mutatja. A célokhoz választható fókusz és eseménydátum menthető. A megadott célok a tervező bemenetében megjelennek, az alapvető tervezési korlátokkal együtt.

A FORTH Engine javasolja a konfliktusos, jövőbeli edzés közeli elérhető napra mozgatását, ha a szomszédos terhelés és a néptáncrend engedi. Megmutatja az érintett edzést, az eredeti és a javasolt dátumot, az okot és az elérhető wellnessnapok számát. A változás felhasználói jóváhagyásra vár. Bizonytalan, ütköző vagy már lezárt időpontot nem módosít automatikusan. A jóváhagyott módosítás visszafordítása új revíziót hoz létre, és újra ellenőrzi a naptári ütközést, a terhelési szomszédságot, az aktív korlátozásokat és a frissebb tervet.

A döntésnapló az adatbázisban az új tervrevízióval egy tranzakcióban rögzíti a változás időpontját, az edzést és az előtte–utána állapotot. A már korábban jóváhagyott, auditnapló nélküli terveknek a rendszer nem állít elő utólag kitalált döntési eseményeket. Az adaptáció jelenleg konzervatív naptári változtatás. A hosszú távú terhelésvezérelt progresszióhoz és intenzitásmódosításhoz külön adatminőségi próbák szükségesek.

## Edzésrészletek

A Calendar importált edzéslapja a ténylegesen rendelkezésre álló adatfolyamokat használja. A grafikon csatornánként külön skálát ad, közös kurzorral, tartományválasztással, nagyítással és pásztázással. A tempó futásoknál a sebességadatból készül. A távolság tengely csak monoton, teljes távolságadatnál jelenik meg. A teljes kilométerek részideje mintaközben interpolált. A 30 másodpercnél nagyobb szünetet vagy 200 méternél nagyobb mintaugrást átfogó részidő kimarad. A kiválasztott tartomány pulzusátlaga a rendelkezésre álló minták átlaga. Az emelkedés és ereszkedés becslése csak 3 méteres változásnál lépteti az alapmagasságot, és hiányzó mintánál megszakítja a számítást.

A GPS-ábra a mért útvonalat és a kurzor helyét rajzolja ki. Nincs térképcsempe-kérés, fizetős szolgáltatás vagy helyadat-továbbítás egy új térképszolgáltatóhoz. A validált forrásszakaszok külön megnyithatók. A párosított edzések a tervezett tartományt és a külön megnevezett mért időket és távolságot hasonlítják össze. Az opcionális szubjektív terhelés, érzet és jegyzet verziózva szinkronizálódik. A tervező az elérhető RPE-t az ismert eltelt idővel együtt tudja értékelni.

Egyéni pulzus- és tempózónák, validált aerob decoupling, drift és teljesítményrekordok tárolt referencia és elegendő összehasonlítható mérés mellett adhatók hozzá. A jelenlegi felület tényleges adatot vagy megjelölt becslést mutat. A chart és a visszajelzés új betöltéséhez kapcsolat szükséges. Az offline Calendar megőrzi a korábban cache-elt edzésösszesítést.

