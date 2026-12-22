import { handleApi } from '../../apps/backend/src/index';
import type { Bindings } from '../../apps/backend/src/supabase';

type PagesContext = { request: Request; env: Bindings; waitUntil?: (promise: Promise<unknown>) => void };
export const onRequest = (context: PagesContext) => handleApi(context.request, context.env, undefined,
  context.waitUntil && (promise => context.waitUntil?.(promise)));
