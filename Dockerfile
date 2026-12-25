FROM node:22-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci --include=dev

COPY . .
RUN npm run build

# Ephemeral SQLite path (use a mounted volume in paid environments for persistence)
ENV NODE_ENV=production
ENV PORT=3001
ENV TWIGGY_DB_PATH=/tmp/twiggy.db

EXPOSE 3001

CMD ["npm", "start"]
