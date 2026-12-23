import '../fast-diff/det';
import { edgeDeclarationFailures } from './check';

const { failures, types, instances, flattening } = edgeDeclarationFailures();
console.log(`${types} stateful part types, ${instances} instances (default and attribute variants) checked`);
console.log(`edge parts IC flattening may take: ${flattening.join(', ')}`);
for (const f of failures) console.log(`FAIL ${f}`);
console.log(failures.length ? `${failures.length} failures` : 'OK');
process.exitCode = failures.length ? 1 : 0;
