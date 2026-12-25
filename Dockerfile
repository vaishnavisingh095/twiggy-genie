FROM node:22-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci --include=dev

COPY . .
RUN npm run build

# Persist SQLite on /data volume in production
ENV NODE_ENV=production
ENV PORT=3001
ENV TWIGGY_DB_PATH=/data/twiggy.db

EXPOSE 3001

CMD ["npm", "start"]
