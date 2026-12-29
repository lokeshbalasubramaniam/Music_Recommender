import { build } from 'esbuild';
await build({ entryPoints: ['src/spotify.ts', 'src/moodProfiles.ts', 'src/api.ts'], outdir: '.test-build', platform: 'node', format: 'esm', target: 'node22' });
