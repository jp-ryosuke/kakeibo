FROM rustlang/rust:nightly-alpine
RUN apk add --no-cache bash musl-dev postgresql18-client
RUN cargo install kache --locked
ENV RUSTC_WRAPPER=kache \
    KACHE_CACHE_DIR=/kache-cache
WORKDIR /app
EXPOSE 8080
CMD ["sh", "-c", "touch /tmp/app.log && tail -F /tmp/app.log"]
