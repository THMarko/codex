# FORTH Dashboard

A FORTH egy személyes edzéstervező és életmód-dashboard. Az angol felület React, TypeScript és Vite alapon fut. A bejelentkezett tervezés elsődleges referenciája a [FORTH Engine 2.0 specifikáció](docs/FORTH_Engine_2.0_Professional_Specification.md).

## Helyi indítás

A build Node.js 24 és pnpm 11 alatt ellenőrzött.

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm test
pnpm build
```

A `pnpm dev` a böngészőben tárolt fejlesztői Dashboardot indítja. A szerveres bejelentkezéshez, az Engine 2.0 jóváhagyásához és a szinkronhoz a [beállítási útmutató](docs/phase-1.md) szerint indítsd a Cloudflare Pages Functions környezetet.

Az Engine 2.0 külön is futtatható. A verziózott tesztadat szintetikus.

```sh
pnpm --silent engine:plan tests/fixtures/forth-engine-2-snapshot.json
```

## Kódszerkezet

| Útvonal | Felelősség |
| --- | --- |
| `src/` | React Dashboard, profil, tervezés és PWA shell |
| `packages/engine-core/` | Determinisztikus tervezés, adatminőség és edzéselemzés |
| `packages/intervals/` | Szerveroldali Intervals.icu adapter és edzésformátum |
| `apps/backend/` | Hitelesítés, adatbázis-hozzáférés, szinkron és tervjóváhagyás |
| `functions/api/` | Cloudflare Pages HTTP belépési pont |
| `supabase/` | PostgreSQL-migrációk, RLS, Auth-beállítás és pgTAP |
| `tests/` | Engine-, API-, integrációs és PWA-tesztek |

A [2. fázis szinkronizációs leírása](docs/phase-2.md) tartalmazza az automatikus frissítés, az Intervals.icu naptár és a párosítás működését.

A [3. fázis felületi leírása](docs/phase-3.md) rögzíti az elsődleges nézeteket, a rövidebb műveleti útvonalakat és a kapcsolódó teszteket.

Az [első fázis állapota és telepítési útmutatója](docs/phase-1.md) tartalmazza a működő folyamatokat és az éles próbák pontos lépéseit. A [korábbi helyi tervező](docs/forth-engine-v1.md) dokumentációja a meglévő böngészős tervekhez maradt elérhető.
