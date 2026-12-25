import express from 'express';
import cors from 'cors';
import authRoutes from './modules/auth/auth.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';
import searchRoutes from './modules/search/search.routes.js';
import bookingRoutes from './modules/booking/booking.routes.js';
import { errorHandler } from './middleware/errorHandler.js';
import trainRoutes from './modules/train/train.routes.js';

export function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/bookings', bookingRoutes);
  app.use('/api', searchRoutes);
  app.use('/api/trains', trainRoutes);

  app.use(errorHandler);
  return app;
}