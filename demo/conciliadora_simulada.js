// Simulador da API da Conciliadora para o ambiente demo (dados fictícios; nada sai da máquina).
// Sobe junto com a API demo (subir.sh), que chama este endereço no lugar do configurado na empresa
// (variável CONCILIADORA_URL_SIMULADA). Aceita só o token fictício do gerador (dados/conciliadora.js).
// Sozinho: node demo/conciliadora_simulada.js [porta]   (padrão 3099)
const http = require('http');
const fs = require('fs');
const path = require('path');

const ARQUIVO_PAGAMENTOS = path.join(__dirname, 'conciliadora_pagamentos.json');
const pagamentos = () => { try { return JSON.parse(fs.readFileSync(ARQUIVO_PAGAMENTOS, 'utf8')); } catch (e) { return []; } };

const PORTA = Number(process.argv[2] || process.env.PORTA_CONCILIADORA || 3099);
const TOKEN = 'token-ficticio-demo';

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
    // Pagamentos gerados por dados/conciliadora_previa.js; o filtro OData usado pelo SAX é RefoId, Estabelecimento e DataPagamento
    const filtro = url.searchParams.get('$filter') || '';
    const refo = (filtro.match(/RefoId eq (\d+)/) || [])[1];
    const de = (filtro.match(/DataPagamento ge (\d{4}-\d{2}-\d{2})/) || [])[1];
    const ate = (filtro.match(/DataPagamento le (\d{4}-\d{2}-\d{2})/) || [])[1];
    const top = Number(url.searchParams.get('$top') || 0);
    if (top > 1000) return json(400, { Message: `The limit of '1000' for Top query has been exceeded. The value from the incoming request is '${top}'.` });
    const lista = pagamentos().filter((p) => String(p.RefoId) === refo
      && (!de || p.DataPagamento.slice(0, 10) >= de) && (!ate || p.DataPagamento.slice(0, 10) <= ate));
    const skip = Number(url.searchParams.get('$skip') || 0);
    const pagina = lista.slice(skip, top ? skip + top : undefined);
    return json(200, { ...(url.searchParams.get('$count') === 'true' ? { '@odata.count': lista.length } : {}), value: pagina });
  }
  return json(404, { Message: 'No HTTP resource was found that matches the request URI.' });
}).listen(PORTA, '127.0.0.1', () => console.log(`Conciliadora simulada em http://127.0.0.1:${PORTA}/api`));
