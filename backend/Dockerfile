FROM rust:1-alpine
RUN apk add --no-cache musl-dev
WORKDIR /app
COPY Cargo.toml ./
COPY src ./src
COPY migrations ./migrations
RUN cargo build
EXPOSE 8080
CMD ["sh", "-c", "while :; do sleep 3600; done"]
