FROM node:22-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install

FROM node:22-alpine AS builder
WORKDIR /app
ARG JITSI_DOMAIN
ARG JITSI_APP_ID
ARG JITSI_APP_SECRET
ENV JITSI_DOMAIN=$JITSI_DOMAIN
ENV JITSI_APP_ID=$JITSI_APP_ID
ENV JITSI_APP_SECRET=$JITSI_APP_SECRET
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
EXPOSE 3000
CMD ["node", "server.js"]
