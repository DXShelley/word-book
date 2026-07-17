FROM docker.m.daocloud.io/library/node:22.23.1-alpine
WORKDIR /app
COPY package*.json ./
RUN sed -i 's|https://dl-cdn.alpinelinux.org/alpine|https://mirrors.tuna.tsinghua.edu.cn/alpine|g' /etc/apk/repositories \
  && apk add --no-cache python3 make g++ \
  && npm config set registry https://registry.npmmirror.com \
  && npm ci
COPY src ./src
COPY migrations ./migrations
COPY public ./public
COPY tsconfig.json ./
RUN npm run build \
  && npm prune --omit=dev \
  && apk del python3 make g++
ENV NODE_ENV=production DATABASE_PATH=/data/word-book.db PORT=3000 HOST=0.0.0.0
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "dist/server.js"]
