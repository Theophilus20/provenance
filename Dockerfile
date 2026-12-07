# Provenance: one container that serves the API and the built web app.
# Works on Render, Railway, Fly.io, Google Cloud Run, a VPS, or locally with Docker.
FROM node:24-slim

WORKDIR /app

# install dependencies first so they are cached between builds
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# public values baked into the web app at build time (optional)
ARG VITE_SOCIAL_X=""
ARG VITE_SOCIAL_INSTAGRAM=""
ARG VITE_SOCIAL_TELEGRAM=""
ARG VITE_API_BASE=""
ENV VITE_SOCIAL_X=$VITE_SOCIAL_X VITE_SOCIAL_INSTAGRAM=$VITE_SOCIAL_INSTAGRAM VITE_SOCIAL_TELEGRAM=$VITE_SOCIAL_TELEGRAM VITE_API_BASE=$VITE_API_BASE
RUN npm run build

# the database lives on a mounted volume (Railway: add a volume at /data) so verdicts and the track record survive redeploys
ENV NODE_ENV=production DATA_DIR=/data TRUST_PROXY=1
RUN mkdir -p /data

EXPOSE 8787
CMD ["npm", "start"]
