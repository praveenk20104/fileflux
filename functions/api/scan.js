// Cloudflare Pages Function: POST /api/scan → FileFlux reading & translation service.
// Set ANTHROPIC_API_KEY (and optional settings, see server/scan-core.mjs) in Pages → Settings → Environment variables.
import { handleScan } from '../../server/scan-core.mjs';
export const onRequest = (ctx) => handleScan(ctx.request, ctx.env);
