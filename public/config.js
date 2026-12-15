/* FileFlux runtime configuration – edit this file after deploying (no rebuild needed).

   officeServer   URL of the FileFlux Office server (LibreOffice) for pixel-perfect Word/PowerPoint -> PDF
                  with selectable text, and old .doc / .ppt files. Leave '' to run everything in the browser.
                  Example: 'https://fileflux-office-xxxxx.a.run.app'
   errorEndpoint  Optional URL that receives a small JSON report when a conversion crashes unexpectedly
                  (tool name, error message, browser). File names and file contents are NEVER sent.
                  Works with any webhook / logging service that accepts POST JSON.
   sentryDsn      Optional Sentry DSN (sentry.io) for crash reports. Only the error message, stack and tool name are sent –
                  no file names, file contents, breadcrumbs or personal data.
   webcodecs      false = never use hardware (WebCodecs) video encoding, always use FFmpeg.
   videoThreads   false = never use the multi-threaded FFmpeg engine.
   bgModelUrl     Optional URL of the background-removal model (.onnx). Leave '' to use the copy in /vendor/bg.
   scanApi        Scan Files reading & translation service. Default '/api/scan' (the serverless function that comes with
                  this project on Cloudflare Pages, Netlify and Vercel). If the site is hosted elsewhere, run
                  server/scan-server.mjs and put its full URL here, e.g. 'https://fileflux-scan-xxxxx.a.run.app/api/scan'.
   bgModes        Optional order of AI engines to try, e.g. ['cpu', 'cpu1'] to never use the GPU. Default: ['gpu', 'cpu', 'cpu1']. */
window.FILEFLUX_CONFIG = {
  officeServer: '',
  errorEndpoint: '',
  sentryDsn: '',
  webcodecs: true,
  videoThreads: true,
  bgModelUrl: '',
  scanApi: '/api/scan',
};
