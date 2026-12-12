FROM rust:1-bookworm AS build
WORKDIR /src
COPY server server
RUN cargo build --release --manifest-path server/Cargo.toml

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tzdata && rm -rf /var/lib/apt/lists/* && useradd --system --home /app spoje && mkdir -p /data && chown spoje /data
WORKDIR /app
COPY --from=build /src/server/target/release/slovak-transit /app/slovak-transit
COPY web /app/web
ENV HOST=0.0.0.0 PORT=8080 DATA_DIR=/data WEB_DIR=/app/web
VOLUME /data
EXPOSE 8080
USER spoje
CMD ["/app/slovak-transit"]
