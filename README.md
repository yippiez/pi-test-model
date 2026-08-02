# pi-test-model

Register the deterministic echo/echo provider for Pi extension development.

## Install

```bash
pi install git:github.com/yippiez/pi-test-model
```

Project-local installation:

```bash
pi install -l git:github.com/yippiez/pi-test-model
```

## Development

```bash
npm install
npm run typecheck
pi --no-extensions -e ./extensions/pi-test-model/index.ts
```

Extracted from [pchain](https://github.com/yippiez/pchain).
