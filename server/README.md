# FileFlux Office server (optional)

Gives FileFlux **pixel-perfect Word / PowerPoint → PDF with selectable text**, and support for old
`.doc`, `.ppt` and `.rtf` files, using LibreOffice. Every other tool keeps running 100% in the browser.

* No npm dependencies – one file, `office-server.mjs`
* Every job gets its own LibreOffice profile, so jobs run in parallel safely
* Queues work above the CPU count, size limit (`MAX_MB`, default 100) and timeout (`TIMEOUT_S`, default 120)
* `GET /health` for load balancers · `POST /convert?to=pdf` with the file as the request body

## Option A – Google Cloud Run (recommended: scales to zero, pay per use)

```bash
cd server
gcloud run deploy fileflux-office --source . --region asia-south1 \
  --memory 2Gi --cpu 2 --concurrency 4 --max-instances 20 --allow-unauthenticated \
  --set-env-vars ALLOWED_ORIGINS=https://YOUR-SITE.netlify.app,CONCURRENCY=2
```
Cloud Run starts more containers automatically when many people convert at once, and none when idle.

## Option B – Render.com
Create a **Web Service → Docker**, root directory `server`, then add the environment variable
`ALLOWED_ORIGINS=https://YOUR-SITE.netlify.app`. (A `render.yaml` is included.)

## Option C – any VPS with Docker
```bash
cd server && docker build -t fileflux-office .
docker run -d --restart=always -p 8080:8080 -e ALLOWED_ORIGINS=https://YOUR-SITE.netlify.app fileflux-office
```
Put it behind HTTPS (Caddy / Nginx / Cloudflare) – the website can only call an `https://` server.

## Connect it to the website
In the deployed site, edit `config.js`:
```js
window.FILEFLUX_CONFIG = { officeServer: 'https://fileflux-office-xxxxx.a.run.app', ... };
```

## Check it works
```bash
curl https://YOUR-SERVER/health
curl -X POST -H "X-File-Name: test.docx" --data-binary @test.docx "https://YOUR-SERVER/convert?to=pdf" -o test.pdf
```
