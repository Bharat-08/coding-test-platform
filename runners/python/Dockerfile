FROM python:3.13-slim-bookworm@sha256:ed86c82274b3c69b52fb5820f358f0bd7df0b603332063cb5c6e32bd220c3e6e

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN groupadd --gid 10001 runner \
    && useradd --uid 10001 --gid runner --no-create-home --shell /usr/sbin/nologin runner

COPY --chmod=0555 run-python /usr/local/bin/run-python

USER 10001:10001
WORKDIR /workspace
ENTRYPOINT ["/usr/local/bin/run-python"]
