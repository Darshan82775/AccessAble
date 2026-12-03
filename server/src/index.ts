import { createApp } from './app.ts';
import { serverEnv } from './config/env.ts';

const app = createApp();

app.listen(serverEnv.PORT, () => {
  console.log(`AccessAble API server listening on http://localhost:${serverEnv.PORT}`);
});
