FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV STOL5_DATA=/data/stol5-data.json
ENV STOL5_USERS=/data/stol5-users.json
ENV STOL5_REQUIRE_KEYED_MUTATIONS=1
ENV STOL5_REQUIRE_ORIGIN=1
ENV STOL5_SECURE_COOKIES=1
COPY . .
RUN mkdir -p /data \
 && cp stol5-data.demo.json /data/stol5-data.json \
 && cp stol5-users.demo.json /data/stol5-users.json
EXPOSE 3000
CMD ["node", "server.mjs"]
