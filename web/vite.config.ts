import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // Relative asset URLs: DeWEB/TapeKit serve the site from a container path, not a domain root.
  base: './',
  test: { include: ['src/**/*.test.ts'] },
});
