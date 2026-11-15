ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ARG SOURCE_DATE_EPOCH
# COPY --chmod would create missing parent folders without the search bit, so the relay user could not open its
# files. WORKDIR creates them root-owned and traversable; the files themselves stay read-only.
WORKDIR /opt/counterfact/bundle
WORKDIR /opt/counterfact/relay
WORKDIR /app
COPY --chown=0:0 --chmod=0444 runtime.mjs release.pub /app/
COPY --chown=0:0 --chmod=0444 *sealed.json /opt/counterfact/bundle/
COPY --chown=0:0 --chmod=0444 model-credential.enc /opt/counterfact/relay/model-credential.enc
COPY --chown=0:0 --chmod=0555 lock-root /app/lock-root
COPY --chown=0:0 --chmod=0444 engine-bootstrap.mjs engine-channel.node /nodejs/
COPY --chown=0:0 --chmod=0444 engine-resources.json /app/engine-resources.json
ENV NODE_ENV=production TMPDIR=/tmp
LABEL tee.launch_policy.allow_mount_destinations="/tmp"
LABEL tee.launch_policy.allow_capabilities="true"
LABEL tee.launch_policy.allow_cgroups="true"
LABEL tee.launch_policy.allow_cmd_override="false"
LABEL tee.launch_policy.allow_env_override="COUNTERFACT_RELAY_RAW_CLOCK"
# Confidential Space opens only the ports an image exposes, so without this the relay cannot be reached.
EXPOSE 8443/tcp
USER 0:0
ENTRYPOINT ["/app/lock-root"]
CMD []
