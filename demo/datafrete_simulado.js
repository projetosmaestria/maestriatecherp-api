// Simulador da API da Datafrete (cotação de fretes) para o ambiente demo e os testes (dados fictícios; nada sai da
// máquina). Nenhum teste do SAX Web chama a Datafrete de verdade.
// Sobe junto com a API demo (subir.sh); a integração Datafrete da empresa 1 do demo aponta a URL para cá
// (demo/dados/datafrete.js).
// Sozinho: node demo/datafrete_simulado.js [porta]   (padrão 3084)
// Nos testes: const sim = require('./demo/datafrete_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Rotas imitadas (formato do desktop, uIntegracaoDatafrete.pas):
//   POST /            { token, cepOrigem, cepDestino, produtos: [{ sku, qtd, preco, peso, largura, altura, comprimento, volume }], infComp }
//                     → { codigo_retorno: 1, id_cotacao, data: [{ tp_entrega, nome_transportador, cnpj_transportador, descricao,
//                         valor_frete_exibicao, valor_frete, valor_icms, aliquota_icms, prazo_exibicao, prazo, cod_tabela, ... }] }
//                     token errado → { codigo_retorno: 0, mensagem }; CEP de destino 99999999 → data vazia (sem transportadora)
//   POST /cotacao     { token, cod_tabela, pedido, serie_documento, cotacao_id } → { codigo_retorno: 1 } (cotação desconhecida → 0)
// Controle (só do simulador): GET /_simulador/estado, POST /_simulador/reiniciar, POST /_simulador/config { falhar500, demorarMs }.
const http = require('http');
const crypto = require('crypto');

const TOKEN = 'token-ficticio-datafrete';

// Transportadoras fictícias (cod_tabela = "Código no Datafrete" dos fornecedores do demo)
const TABELAS = [
  { cod_tabela: '51', nome: 'RAPIDO SUL TRANSPORTES (FICTICIA)', cnpj: '11.222.333/0001-81', descricao: 'Rápido Sul - região', base: 38, kg: 2.4, prazo: 1, tipo: 'ENTREGA_DIRETA' },
  { cod_tabela: '31', nome: 'EXPRESSO HORIZONTE LTDA (FICTICIA)', cnpj: '22.333.444/0001-90', descricao: 'Expresso Horizonte - econômico', base: 55, kg: 1.6, prazo: 3, tipo: 'ENTREGA_DIRETA' },
  { cod_tabela: '77', nome: 'TRANSLOG PARANA (FICTICIA)', cnpj: '33.444.555/0001-00', descricao: 'Translog - retira na filial', base: 20, kg: 1.1, prazo: 5, tipo: 'RETIRA' },
];

const r2 = (v) => Math.round(v * 100) / 100;
const hoje = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
const hora = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(11, 19);

function criar() {
  let estado = { cotacoes: new Map(), notas: [], chamadas: 0 };
  let config = { falhar500: false, demorarMs: 0 };

  function calcular(corpo) {
    if (!corpo || corpo.token !== TOKEN) return { codigo_retorno: 0, mensagem: 'Token inválido.' };
    const produtos = Array.isArray(corpo.produtos) ? corpo.produtos : [];
    if (!produtos.length) return { codigo_retorno: 0, mensagem: 'Nenhum produto informado.' };
    const id = crypto.randomUUID();
    const pesoTotal = produtos.reduce((s, p) => s + (Number(p.peso) || 0) * (Number(p.qtd) || 0), 0);
    const cubado = produtos.reduce((s, p) => s + (Number(p.largura) || 0) * (Number(p.altura) || 0) * (Number(p.comprimento) || 0) * 300 * (Number(p.qtd) || 0), 0);
    const peso = Math.max(pesoTotal, cubado);
    const valorMercadoria = produtos.reduce((s, p) => s + (Number(p.preco) || 0) * (Number(p.qtd) || 0), 0);
    const semDestino = String(corpo.cepDestino) === '99999999';
    const lista = semDestino ? [] : TABELAS.map((t) => {
      const valor = r2(t.base + peso * t.kg + valorMercadoria * 0.003);
      return {
        tp_entrega: t.tipo, nome_transportador: t.nome, cnpj_transportador: t.cnpj, cod_transportador: '', descricao: t.descricao,
        valor_frete_exibicao: valor.toFixed(2), valor_frete: valor.toFixed(2), valor_icms: 0, aliquota_icms: 0,
        prazo_exibicao: t.prazo, prazo: t.prazo, data_simulacao: hoje(), hora_simulacao: hora(), forma_frete: '', cod_tabela: t.cod_tabela, redespacho: [],
      };
    });
    const ordenacao = corpo.infComp && Number(corpo.infComp.tipo_ordenacao) === 1 ? 'prazo' : 'valor';
    lista.sort((a, b) => (ordenacao === 'prazo' ? a.prazo - b.prazo : Number(a.valor_frete) - Number(b.valor_frete)));
    estado.cotacoes.set(id, { corpo: { ...corpo, token: '***' }, data: lista });
    return { codigo_retorno: 1, id_cotacao: id, data: lista };
  }

  function nota(corpo) {
    if (!corpo || corpo.token !== TOKEN) return { codigo_retorno: 0, mensagem: 'Token inválido.' };
    if (!estado.cotacoes.has(String(corpo.cotacao_id || ''))) return { codigo_retorno: 0, mensagem: 'Cotação não encontrada.' };
    estado.notas.push({ ...corpo, token: '***' });
    return { codigo_retorno: 1, mensagem: 'Pedido registrado.' };
  }

  const servidor = http.createServer((req, res) => {
    let bruto = '';
    req.on('data', (c) => { bruto += c; });
    req.on('end', () => {
      const responder = (status, obj) => {
        setTimeout(() => {
          res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(obj));
        }, config.demorarMs || 0);
      };
      let corpo = null;
      try { corpo = bruto ? JSON.parse(bruto) : null; } catch (e) { return responder(400, { codigo_retorno: 0, mensagem: 'JSON inválido.' }); }
      const url = req.url.split('?')[0].replace(/\/+$/, '') || '/';
      if (url === '/_simulador/estado') return responder(200, { chamadas: estado.chamadas, cotacoes: estado.cotacoes.size, notas: estado.notas });
      if (url === '/_simulador/reiniciar') { estado = { cotacoes: new Map(), notas: [], chamadas: 0 }; config = { falhar500: false, demorarMs: 0 }; return responder(200, { ok: true }); }
      if (url === '/_simulador/config') { config = { ...config, ...(corpo || {}) }; return responder(200, config); }
      if (req.method !== 'POST') return responder(404, { codigo_retorno: 0, mensagem: 'Rota não encontrada.' });
      estado.chamadas += 1;
      if (config.falhar500) return responder(500, { codigo_retorno: 0, mensagem: 'Erro interno simulado.' });
      if (url === '/') return responder(200, calcular(corpo));
      if (url === '/cotacao') return responder(200, nota(corpo));
      return responder(404, { codigo_retorno: 0, mensagem: 'Rota não encontrada.' });
    });
  });

  return {
    TOKEN,
    estado: () => estado,
    ouvir: (porta = 3084) => new Promise((ok) => servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port))),
    fechar: () => new Promise((ok) => servidor.close(() => ok())),
  };
}

module.exports = { criar, TOKEN, TABELAS };

if (require.main === module) {
  const porta = Number(process.argv[2]) || 3084;
  criar().ouvir(porta).then((p) => console.log(`Datafrete simulada em http://127.0.0.1:${p}`));
}
