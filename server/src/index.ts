import { createApp } from './app.ts';
import { getAllowedCorsOrigins, serverEnv } from './config/env.ts';

const app = createApp();
const allowedCorsOrigins = getAllowedCorsOrigins();

app.listen(serverEnv.PORT, () => {
  console.log(`AccessAble API server listening on http://localhost:${serverEnv.PORT}`);
  console.log(
    `Allowed CORS origins: ${allowedCorsOrigins.length > 0 ? allowedCorsOrigins.join(', ') : '(none)'}`,
  );
});
