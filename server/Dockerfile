# FileFlux Office server – LibreOffice + Node, no npm dependencies
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      libreoffice-writer libreoffice-impress libreoffice-calc poppler-utils \
      fonts-dejavu fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea fonts-noto-core fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY office-server.mjs .
ENV PORT=8080 SOFFICE=soffice
EXPOSE 8080
USER node
CMD ["node", "office-server.mjs"]
