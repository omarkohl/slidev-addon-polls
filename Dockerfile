# The standalone poll backend, for decks built with `slidev build` and hosted statically.
#
#   docker build -t slidev-polls .
#   docker run -d -p 3031:3031 -e TOKEN=your-presenter-password -v polls:/data slidev-polls
#
# Answers are kept in /data/polls.json. Proxy `<deck url>/polls` to port 3031, and present
# from `<deck url>/presenter?password=your-presenter-password`. See the README.
FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production PORT=3031 DATA_FILE=/data/polls.json

COPY package.json ./
# --ignore-scripts: `prepare` builds the voting page, which the static deck ships instead.
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund

COPY protocol.ts ./
COPY server/polls.ts server/store.ts server/standalone.ts ./server/

RUN mkdir /data && chown node:node /data
VOLUME /data
USER node

EXPOSE 3031
CMD ["node", "server/standalone.ts"]
