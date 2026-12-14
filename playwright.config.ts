import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  workers: 2, // the software-WebGL 3D test is memory hungry
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'off',
    // software WebGL so the 3D view renders in headless CI
    launchOptions: { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] },
  },
  webServer: [
    {
      command: 'pnpm --filter @fm/app build && pnpm --filter @fm/app preview --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // the mock robot (M8): the simulator behind the WebSocket protocol, at ×20
      command: 'pnpm robot --port 8090 --speed 20',
      port: 8090,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
  projects: [
    { name: 'phone', use: { ...devices['Pixel 5'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
});
