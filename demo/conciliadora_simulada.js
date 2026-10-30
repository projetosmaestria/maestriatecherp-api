// Simulador da API da Conciliadora para o ambiente demo (dados fictícios; nada sai da máquina).
// Sobe junto com a API demo (subir.sh), que chama este endereço no lugar do configurado na empresa
// (variável CONCILIADORA_URL_SIMULADA). Aceita só o token fictício do gerador (dados/conciliadora.js).
// Sozinho: node demo/conciliadora_simulada.js [porta]   (padrão 3099)
const http = require('http');

const PORTA = Number(process.argv[2] || process.env.PORTA_CONCILIADORA || 3099);
const TOKEN = 'token-ficticio-demo';
const REFO_ID = '4321';
const REFO_ID_PIX = '4322';

const MEIOS = [[1, 'POS'], [2, 'TEF'], [3, 'E-commerce'], [4, 'Link de pagamento'], [5, 'Mobile (maquininha no celular)']]
  .map(([Codigo, Descricao]) => ({ Codigo, Descricao }));
const PRODUTOS = [
  [10, 'Mastercard Crédito à vista', 'Crédito'], [11, 'Mastercard Crédito parcelado', 'Crédito'], [12, 'Maestro Débito', 'Débito'],
  [20, 'Visa Crédito à vista', 'Crédito'], [21, 'Visa Crédito parcelado', 'Crédito'], [22, 'Visa Electron Débito', 'Débito'],
  [30, 'Elo Crédito', 'Crédito'], [31, 'Elo Débito', 'Débito'], [40, 'Hipercard Crédito', 'Crédito'], [50, 'PIX', 'PIX'],
].map(([Codigo, Nome, Modalidade]) => ({ Codigo, Nome, Modalidade }));

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (status, dados) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(dados)); };
  if (req.headers.authorization !== TOKEN) return json(401, { Message: 'Authorization has been denied for this request.' });
  const caminho = url.pathname.replace(/^\/api/, '');
  if (caminho === '/MeiosCaptura') return json(200, MEIOS);
  if (caminho === '/Produtos') return json(200, PRODUTOS);
  if (caminho === '/ConsultaPagamento') {
    const refo = ((url.searchParams.get('$filter') || '').match(/RefoId eq (\d+)/) || [])[1];
    const total = refo === REFO_ID ? 186 : refo === REFO_ID_PIX ? 12 : 0;
    return json(200, { '@odata.count': total, value: [] });
  }
  return json(404, { Message: 'No HTTP resource was found that matches the request URI.' });
}).listen(PORTA, '127.0.0.1', () => console.log(`Conciliadora simulada em http://127.0.0.1:${PORTA}/api`));
