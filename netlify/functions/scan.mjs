// Netlify Function: /api/scan (routed in netlify.toml) → FileFlux reading & translation service.
// Set ANTHROPIC_API_KEY (and optional settings, see server/scan-core.mjs) in Site configuration → Environment variables.
import { handleScan } from '../../server/scan-core.mjs';
export default (req) => handleScan(req, process.env);
