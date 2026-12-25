import { env } from './config/env.js';
import { createApp } from './app.js';
import { startHoldSweeper } from './modules/jobs/holdSweeper.js';

const app = createApp();
startHoldSweeper(env.sweeperIntervalMs);

app.listen(env.port, () => {
  console.log(`Railway-Booking API listening on http://localhost:${env.port}`);
});