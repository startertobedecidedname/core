import { createConfig } from '@platform/config/eslint';

export default createConfig({ kind: 'app', tsconfigRootDir: import.meta.dirname });
