import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger, httpLogSerializers } from './utils/logger.js';
import { apiRoutes } from './routes/index.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/error.js';
import swaggerUi from 'swagger-ui-express';
import { openApiDoc, swaggerUiOptions } from './docs/swagger.js';

// The Express app without listen(), so tests can use it with supertest.
// options.loginRateLimit: login attempts per 15 minutes per IP (default 10).
export function createApp(options = {}) {
  const app = express();

  app.set('trust proxy', 1); // behind Render's proxy: correct req.ip for audit and rate limits
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(
    cors({
      origin: env.FRONTEND_URL,
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Branch-Id', 'If-Match'],
      exposedHeaders: ['Content-Disposition'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(
    pinoHttp({
      logger,
      autoLogging: env.NODE_ENV !== 'test',
      serializers: httpLogSerializers,
    }),
  );

  app.use('/api/v1', apiRoutes(options));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiDoc, swaggerUiOptions));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
