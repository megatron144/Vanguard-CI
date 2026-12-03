FROM alpine:3.20

# Install only required read-only scanning tools, create unprivileged user 10001,
# and strip the package manager and shell history from the runtime image.
RUN apk add --no-cache python3 ripgrep jq \
    && addgroup -g 10001 -S vanguarduser \
    && adduser -u 10001 -S -G vanguarduser -H -D vanguarduser \
    && mkdir -p /opt/vanguard /work \
    && chown 10001:10001 /work \
    && rm -rf /sbin/apk /lib/apk /etc/apk /usr/share/apk /var/cache/apk/* /root/.ash_history

COPY --chown=root:root scan.sh /opt/vanguard/scan.sh
COPY --chown=root:root default-rules.json /opt/vanguard/default-rules.json
RUN chmod 0555 /opt/vanguard/scan.sh && chmod 0444 /opt/vanguard/default-rules.json

ENV HISTFILE=/dev/null \
    HOME=/tmp

USER 10001:10001
WORKDIR /work

# HEALTHCHECK NONE: Ephemeral one-shot scanner container; exits immediately after emitting JSON to stdout.
HEALTHCHECK NONE

ENTRYPOINT ["/opt/vanguard/scan.sh"]
