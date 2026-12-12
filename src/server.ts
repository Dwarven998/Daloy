// Local / long-running server entry point. (Vercel uses api/index.ts instead.)
import config from './shared/config';
import { createApp } from './app';

const app = createApp();
app.listen(config.port, () => {
  console.log(`EventPass running at ${config.appUrl} (port ${config.port}, ${config.env})`);
  console.log(`  Attendee site:  ${config.appUrl}/`);
  console.log(`  Staff sign-in:  ${config.appUrl}/staff/login`);
});
