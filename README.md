# ZMarket

Simple OTC marketplace with zk proof support.

What we kept:
- `frontend`: marketplace app (Vite + React + TS)
- `backend`: API for zk proof sessions and listing helpers
- `circuits`: circom circuit and build files

## Quick start

1) Frontend
```bash
cd frontend
npm install
npm run dev
```

2) Backend
```bash
cd backend
npm install
npm run dev
```

3) Circuits
```bash
cd circuits
npm install
./build.sh
```

## Notes
- Frontend expects a running backend at localhost by default
- You need Node 20+
- To use native proving you can add rapidsnark, otherwise snarkjs is used
