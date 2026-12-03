import { createConfig } from './eslint.js';

export default createConfig({ kind: 'package', tsconfigRootDir: import.meta.dirname });
