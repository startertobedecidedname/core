import { createConfig } from '@platform/config/eslint';

export default createConfig({ kind: 'package', tsconfigRootDir: import.meta.dirname });
