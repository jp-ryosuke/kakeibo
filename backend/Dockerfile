FROM rustlang/rust:nightly-alpine
RUN apk add --no-cache bash musl-dev
WORKDIR /app
EXPOSE 8080
CMD ["sh", "-c", "while :; do sleep 3600; done"]
