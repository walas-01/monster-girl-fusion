import express from 'express';
import type { NextFunction, Request, Response, Router } from 'express'; // importes para tipos de TypeScript

export function handleError(
  error: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
) {
  console.error('Unhandled request error.');

  if (res.headersSent) {
    next(error);
    return;
  }

  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Internal server error.',
    },
  });
}




export function createApp(authRouter?: Router, trustProxy: string[] = [], playerRouter?: Router, monsterRouter?: Router, eggRouter?: Router, expeditionRouter?: Router) {
  const app = express();

  app.disable('x-powered-by'); // remueve cabezera que anuncia que uso Express

  if (trustProxy.length > 0) {
    app.set('trust proxy', trustProxy);
  }

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });


  // ----------------------------------------------------------------- [ Routes ] -

  if (authRouter) {
    app.use('/api/auth', authRouter);
  }
  if (playerRouter) {
    app.use('/api/player', playerRouter);
  }
  if (monsterRouter) {
    app.use('/api/monsters', monsterRouter);
  }
  if (eggRouter) {
    app.use('/api/eggs', eggRouter);
  }
  if (expeditionRouter) {
    app.use('/api/expeditions', expeditionRouter);
  }

  // Aquí van los routers mios?

  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found.',
      },
    });
  });

  app.use(handleError);

  return app;
}
