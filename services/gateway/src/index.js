require("dotenv").config({ path: require("path").resolve(__dirname, "../../../.env") });
const http = require("http");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");

const { ApolloServer } = require("@apollo/server");
const { expressMiddleware } = require("@apollo/server/express4");
const { makeExecutableSchema } = require("@graphql-tools/schema");
const depthLimit = require("graphql-depth-limit");
const {
  simpleEstimator,
  directiveEstimator,
} = require("graphql-query-complexity");

const { createLogger } = require("@streaming/shared");
const { typeDefs } = require("./schema");
const { resolvers } = require("./resolvers");
const { createDataSources } = require("./datasources");
const { buildRateLimiter } = require("./rate-limiter");

const log = createLogger("gateway");
const PORT = process.env.GATEWAY_PORT || 4000;

const MAX_DEPTH = parseInt(process.env.GQL_MAX_DEPTH || "8", 10);
const MAX_COMPLEXITY = parseInt(process.env.GQL_MAX_COMPLEXITY || "1000", 10);

async function bootstrap() {
  const schema = makeExecutableSchema({ typeDefs, resolvers });
  const rateLimiter = buildRateLimiter();

  const apollo = new ApolloServer({
    schema,
    introspection: process.env.NODE_ENV !== "production",
    // -----------------------------------------------------------------
    // Query limiter — three layers, in order of when they fire:
    //   1. Depth limit  : runs in validation phase  (validationRules)
    //   2. Complexity   : runs in didResolveOperation (plugin) — *after*
    //                     variables are coerced, so it can read them.
    //                     IMPORTANT: do NOT also register createComplexityRule
    //                     as a validationRule. That rule calls
    //                     getVariableValues() during validation when no
    //                     variables exist yet, which throws
    //                     "Variable $x of required type Int! was not provided"
    //                     for any operation that uses required variables.
    //   3. Rate limit   : runs as Express middleware before /graphql.
    // -----------------------------------------------------------------
    plugins: [
      {
        async requestDidStart() {
          return {
            async didResolveOperation({ request, document }) {
              const complexity = require("graphql-query-complexity").getComplexity({
                schema,
                operationName: request.operationName,
                query: document,
                variables: request.variables,
                estimators: [
                  directiveEstimator({ name: "complexity" }),
                  simpleEstimator({ defaultComplexity: 1 }),
                ],
              });
              if (complexity > MAX_COMPLEXITY) {
                throw new Error(
                  `Query is too complex: ${complexity} (max ${MAX_COMPLEXITY}). Please simplify it.`
                );
              }
              log.debug({ complexity, op: request.operationName }, "GraphQL complexity");
            },
          };
        },
      },
    ],
    validationRules: [depthLimit(MAX_DEPTH)],
    formatError: (formatted, err) => {
      log.warn({ err: err?.message, code: formatted.extensions?.code }, "GraphQL error");
      return formatted;
    },
  });

  await apollo.start();

  const app = express();
  app.use(helmet({ contentSecurityPolicy: false }));
  // In production, restrict CORS to the deployed frontend origin.
  // Set CORS_ORIGIN env var to the Vercel URL or "*" for development.
  const corsOrigin = process.env.CORS_ORIGIN || "*";
  app.use(cors({ origin: corsOrigin === "*" ? true : corsOrigin.split(","), credentials: true }));
  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  app.use(
    "/graphql",
    express.json({ limit: "1mb" }),
    // Per-IP / per-user rate limit. This is the "query limiter" preventing
    // abuse of the gateway in addition to depth/complexity limits above.
    async (req, res, next) => {
      const key = req.headers.authorization
        ? `u:${req.headers.authorization.slice(-16)}`
        : `ip:${req.ip}`;
      try {
        await rateLimiter.consume(key);
        next();
      } catch (err) {
        res.status(429).json({
          errors: [{ message: "Too many requests, please slow down." }],
        });
      }
    },
    expressMiddleware(apollo, {
      context: async ({ req }) => {
        // Decode JWT once and pass through to resolvers. Services downstream
        // still re-validate, so a tampered token will be rejected at the
        // service edge.
        const auth = req.headers.authorization || "";
        let user = null;
        if (auth.startsWith("Bearer ")) {
          try {
            user = jwt.verify(auth.slice(7), process.env.JWT_SECRET || "dev-secret");
          } catch {
            user = null;
          }
        }
        return {
          user,
          token: auth.startsWith("Bearer ") ? auth.slice(7) : null,
          dataSources: createDataSources({
            token: auth.startsWith("Bearer ") ? auth.slice(7) : null,
          }),
        };
      },
    })
  );

  const httpServer = http.createServer(app);
  httpServer.listen(PORT, () => {
    log.info(`gateway listening on http://localhost:${PORT}/graphql`);
  });
}

bootstrap().catch((err) => {
  log.error({ err: err.message }, "Failed to start gateway");
  process.exit(1);
});
