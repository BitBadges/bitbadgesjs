cat >dist/cjs/package.json <<!EOF
{
    "type": "commonjs"
}
!EOF
cp src/builder/lifecycle-fixtures.json dist/cjs/builder/lifecycle-fixtures.json
cp src/builder/lifecycle-fixtures.json dist/esm/builder/lifecycle-fixtures.json
bun scripts/fix-json-imports.ts

cat >dist/esm/package.json <<!EOF
{
    "type": "module",
    "sideEffects": false
}
!EOF
