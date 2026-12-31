import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // 服务层测试共用同一个 IndexedDB，串行执行避免互相干扰
    fileParallelism: false,
  },
});
