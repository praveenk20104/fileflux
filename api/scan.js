// Vercel Function: POST /api/scan → FileFlux reading & translation service.
// Set ANTHROPIC_API_KEY (and optional settings, see server/scan-core.mjs) in Project → Settings → Environment Variables.
import { handleScan } from '../server/scan-core.mjs';
export const config = { maxDuration: 300 };
export const POST = (request) => handleScan(request, process.env);
export const OPTIONS = (request) => handleScan(request, process.env);
