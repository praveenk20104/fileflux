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
   bgModelUrl     Optional URL of the background-removal model (.onnx). Leave '' to use /vendor/bg/isnet-general-use-w8.onnx. */
window.FILEFLUX_CONFIG = {
  officeServer: '',
  errorEndpoint: '',
  sentryDsn: '',
  webcodecs: true,
  videoThreads: true,
  bgModelUrl: '',
};
