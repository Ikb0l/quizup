ARG NODE_IMAGE=node:26.13.1-alpine
FROM ${NODE_IMAGE}
USER root
WORKDIR /bot
RUN mkdir -p /state && chown node:node /state
COPY api.mjs menu.mjs handler.mjs worker.mjs configure.mjs avatar.jpg welcome.jpg ./
USER node
HEALTHCHECK --interval=20s --timeout=5s --start-period=30s --retries=3 CMD ["node","worker.mjs","health"]
ENTRYPOINT ["node"]
CMD ["worker.mjs"]
