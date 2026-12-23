// Simulador da API da Qive (captura de notas) para o ambiente demo e os testes: dados fictícios, nada sai da máquina.
// Só o que o "Testar conexão" de Integrações > Qive usa. A API demo aponta para cá com QIVE_URL_BASE.
//   node demo/qive_simulado.js [porta]   (padrão 3085)
// GET /v1/nfe/received com X-API-ID e X-API-KEY abaixo → { status: { code: 200, message: 'Ok' }, count: 0, data: [] }; outro acesso → 401.
const http = require('http');

const API_ID = 'demo-ficticio';
const API_KEY = 'chave-ficticia-demo';

function criar() {
  const servidor = http.createServer((req, res) => {
    const responder = (status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corpo)); };
    if (req.headers['x-api-id'] !== API_ID || req.headers['x-api-key'] !== API_KEY) return responder(401, { status: { code: 401, message: 'Unauthorized' } });
    if (req.method === 'GET' && req.url.startsWith('/v1/nfe/')) return responder(200, { status: { code: 200, message: 'Ok' }, count: 0, data: [] });
    return responder(404, { status: { code: 404, message: 'Not found' } });
  });
  return {
    ouvir: (porta) => new Promise((ok, erro) => { servidor.once('error', erro); servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port)); }),
    fechar: () => new Promise((ok) => servidor.close(ok)),
  };
}

module.exports = { criar, API_ID, API_KEY };

if (require.main === module) {
  criar().ouvir(Number(process.argv[2]) || 3085).then((p) => console.log(`Simulador da Qive em http://127.0.0.1:${p}`))
    .catch((e) => { console.error('Simulador da Qive não subiu:', e.message); process.exit(1); });
}
