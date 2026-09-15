FROM gcc:14-bookworm@sha256:5e927c284bf55a7dc796262e311a0703344f62f41f5621eb56843111b1d37e15

RUN groupadd --gid 10001 runner \
    && useradd --uid 10001 --gid runner --no-create-home --shell /usr/sbin/nologin runner

COPY --chmod=0555 run-cpp /usr/local/bin/run-cpp

USER 10001:10001
WORKDIR /workspace
ENTRYPOINT ["/usr/local/bin/run-cpp"]
