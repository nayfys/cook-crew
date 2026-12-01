# COOK CREW 🍳

Spolupracovari online vareni ve stylu **Overcooked** — 1–4 hráči, Socket.IO, žádný build step.

Kuchařská mapa má čtyři strany a každá strana má svou vlastní surovinu:

| strana | surovina |
|--------|----------|
| sever  | rajče |
| jih    | salát |
| západ  | placka |
| východ | sýr |

Uprostřed je kuchyňský ostrov: prkena (krájení), sporáky (vaření, pozor na spálení),
výdaj housky, skládací pult a dva výdejní okénka. Recepty vždy potřebují suroviny
z více stran — bez spolupráce nic nesvaříš. Samehra funguje tak, že jeden kuchař
oběhne celou mapu; ve dvou/třech/čtyřech se strany rozdělí a hází si suroviny (`Q`).

## Ovládání

- **WASD / šipky** — pohyb (držení)
- **E nebo mezerník** — akce: vzít / položit / krájet (3×) / vařit / složit pokrm / podat / vyhodit (stoupni na koš)
- **Q** — hoď surovinu ve směru, kam se díváš (přehrávání spoluhráčům)
- mobil: dotyčný D-pad + tlačítka AKCE / HAZ

## Lokální spuštění

```sh
npm ci
npm start            # naslouchá na 0.0.0.0:3000
```

Ostatní počítače v síti hrají na `http://<TVOJE-IP>:3000` (server vypíše všechny IP).
Vytvoř místnost, kód spoluhráčům stačí říct.

```sh
npm test             # 20 testu enginu a rooms
```

## Docker

```sh
docker build -t cook-crew .
docker run -p 3000:3000 cook-crew
```

## GitHub

```sh
git init -b main   # (už uděláno, stačí remote)
git add -A && git commit -m "Cook Crew: 1-4 player socket.io cooking game"
git remote add origin https://github.com/<uzivatel>/cook-crew.git
git push -u origin main
```

## Kubernetes

```sh
# 1) build + push obrazu
docker build -t ghcr.io/<uzivatel>/cook-crew:latest .
docker push ghcr.io/<uzivatel>/cook-crew:latest

# 2) uprav image v k8s/deployment.yaml a nasaď
kubectl apply -f k8s/

# 3) hratelnost na jakeemukoliv pocitci site (NodePort)
#    http://<IP-nodu>:30300
```

Místnosti drží v paměti procesu → deployment má `replicas: 1` a `strategy: Recreate`.
Služba je `NodePort` (30300), volitelně `ingress.yaml`. `/healthz` čte readiness i liveness probe.

## Stavba projektu

```
server/server.js            express + socket.io, nasloucha 0.0.0.0
server/socket.js            room/create/join/ready/input/restart handlery
server/managers/RoomManager rooms max 4 hraci, sloty p1..p4
server/game/Kitchen.js      herny engine: mapa, suroviny, krajeni, vareni, recepty, body
client/index.html           canvas klient (HTML/JS, bez buildu)
tests/                      node --test
k8s/                        namespace, deployment, NodePort service, ingress
```
