import { createServer } from 'vite';

const key = process.env.INTERVALS_API_KEY;
const [from, toExclusive] = process.argv.slice(2);
if (!key || !from || !toExclusive) {
  process.stderr.write('Set INTERVALS_API_KEY privately and provide FROM and TO_EXCLUSIVE (YYYY-MM-DD).\n');
  process.exitCode = 1;
} else {
  const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
  const { IntervalsClient, IntervalsError } = await vite.ssrLoadModule('/packages/intervals/src/index.ts');
  try {
    const client = new IntervalsClient({ apiKey: key });
    const [activities, wellness] = await Promise.all([client.getActivities({ from, toExclusive }), client.getWellness({ from, toExclusive })]);
    function counts(result, fields) {
      const { restrictedDays, ...quality } = result.quality;
      return { normalized: result.records.length, quality, restrictedDayCount: restrictedDays.length,
        nonNullFields: Object.fromEntries(fields.map(field => [field, result.records.filter(row => row[field] !== null).length])),
        rateLimit: result.rateLimit };
    }
    process.stdout.write(JSON.stringify({ from, toExclusive,
      activities: counts(activities, ['startedAt', 'distanceM', 'movingS', 'elapsedS', 'avgHrBpm', 'ascentM']),
      wellness: counts(wellness, ['sleepSeconds', 'restingHrBpm', 'hrvMs', 'weightKg', 'bodyFatPercent', 'caloriesConsumedKcal']),
    }, null, 2) + '\n');
  } catch (error) {
    process.stderr.write(JSON.stringify(error instanceof IntervalsError
      ? { code: error.code, status: error.upstreamStatus, retryAfter: error.retryAfterSeconds }
      : { code: 'CHECK_FAILED' }) + '\n');
    process.exitCode = 1;
  } finally {
    await vite.close();
  }
}
