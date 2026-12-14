import pino from 'pino';

const isDev = process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test';

export const logger = pino({
  level: process.env.NODE_ENV === 'test' ? 'silent' : process.env.LOG_LEVEL || 'info',
  ...(isDev && {
    transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } },
  }),
});

// Request log fields. Never log headers: they carry the access token and the refresh cookie.
export const httpLogSerializers = {
  req: (req) => ({ method: req.method, url: req.url }),
  res: (res) => ({ statusCode: res.statusCode }),
};
