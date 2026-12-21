import { handleApi } from '../../apps/backend/src/index';
import type { Bindings } from '../../apps/backend/src/supabase';

export const onRequest = ({ request, env }: { request: Request; env: Bindings }) => handleApi(request, env);
