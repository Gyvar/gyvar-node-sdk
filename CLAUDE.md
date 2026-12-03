@AGENTS.md

# Claude Code notes

- To run one group while iterating: `npx tsc -p tsconfig.test.json && node --test --test-name-pattern="<name>" .test-build/test/*.test.js`.
  Always run the full `npm test` before reporting a change done.
- Do not edit `package.json`'s `"private": true` or the release manifest. Those are maintainer
  decisions.
- If a test under `test/signing.test.ts` fails, report it to the user before changing anything.
