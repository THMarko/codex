import { AccountError, request } from '../../account/api';

export async function togetherResource<T>(owner: string, name: 'assets' | 'league', query: URLSearchParams,
  signal: AbortSignal, change?: object): Promise<T> {
  const result = await request('/api/together/' + name + '?' + query, {
    method: change ? 'POST' : 'GET', signal, headers: { 'X-Forth-User': owner },
    ...(change ? { body: JSON.stringify(change) } : {}),
  });
  const data = await result.json().catch(() => null);
  if (!result.ok || !data) throw new AccountError(data?.error?.message ?? 'This Together view is unavailable.', result.status, null, data?.error?.code ?? null);
  return data;
}
