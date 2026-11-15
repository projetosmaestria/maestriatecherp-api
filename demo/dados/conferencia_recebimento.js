// Compras > Conferência do recebimento (docs/conferencia_recebimento.md): pedidos de compra aprovados, com previsão de
// entrega próxima, para conferir no SAX Web e no aplicativo (prints da wiki). Pedidos (marca demo:conferencia em
// IDENTIFICACAO_INTERNA), todos da filial 1, setor 1:
//   Norte Paraná (6)      não conferido: cimento, lâmpada com o código da caixa com 12 do fornecedor, parafuso,
//                         argamassa com lote e furadeira com série
//   Ferragens Âncora (14) conferido em parte pelo Marcos Antunes no aplicativo (sessão aberta), com avaria e foto
//   Hidrotec (2)          não conferido: tubo de 32 mm; uma leitura do tubo de 40 mm (fora do pedido) já registrada
//   Cimentex (1)          conferido e encerrado pelo Marcos (faltou argamassa)
// Marcos Antunes (5) recebe a permissão 028.09 (conferir) sem a 028.10 (trocar setor). Conferências pela API demo
// (POST /conferencia_recebimento/...), para gravar como a tela grava. Reexecutável: apaga o que gravou e grava de novo.
//   node demo/dados/conferencia_recebimento.js [--limpar]
const u = require('./util');

const MARCA = 'demo:conferencia';
const COMPRADOR = 3; // Rafael Tavares
const RECEBEDOR = 5; // Marcos Antunes
const LOTES = [['L', 184, 'AC3-8120'], ['S', 186, 'FX650-1041'], ['S', 186, 'FX650-1042']];

// [fornecedor, dias até a previsão, pedido no fornecedor, itens: [produto, unidade, quantidade, unitário]]
const PEDIDOS = [
  { chave: 'norte', fornecedor: 6, previsao: 0, pedidoFornecedor: 'NP-4471', itens: [
    [1, 'SC', 40, 36.9], [9062, 'UN', 48, 8.4], [120, 'CX', 10, 41.5], [184, 'SC', 10, 32.8], [186, 'UN', 2, 289.0]] },
  { chave: 'ancora', fornecedor: 14, previsao: -1, pedidoFornecedor: 'FA-20931', itens: [
    [29, 'KG', 50, 18.7], [30, 'PCT', 12, 14.9], [120, 'CX', 6, 41.9]] },
  { chave: 'hidrotec', fornecedor: 2, previsao: 1, pedidoFornecedor: 'PV-812', itens: [[107, 'BR', 30, 21.6]] },
  { chave: 'cimentex', fornecedor: 1, previsao: -2, pedidoFornecedor: '', itens: [[1, 'SC', 60, 36.5], [2, 'SC', 30, 27.9]] },
];
// Código da caixa com 12 lâmpadas trazido do fornecedor (pro_comp_cod_barras, unidade CX = fator 12 em unid_prod)
const CAIXA_LAMPADA = '17894836685535';

async function limpar() {
  const T = u.T;
  const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_comp')} WHERE IDENTIFICACAO_INTERNA = ?`, [MARCA])).map((l) => l.c);
  if (pedidos.length) {
    const lotes = (await u.sql(`SELECT DISTINCT LOTE_SERIE c FROM ${T('principal', 'lotes_series_comp')} WHERE ORDEM IN (?)`, [pedidos])).map((l) => l.c);
    await u.sql(`DELETE FROM ${T('principal', 'lotes_series_comp')} WHERE ORDEM IN (?)`, [pedidos]);
    // Lotes criados pela conferência destes pedidos (sem outro documento)
    for (const [tipo, produto, nome] of LOTES) {
      await u.sql(`DELETE ls FROM ${T('publico', 'lotes_series')} ls WHERE ls.PRODUTO = ? AND ${tipo === 'L' ? 'ls.LOTE' : 'ls.SERIE'} = ?
          AND ls.CODIGO IN (?) AND NOT EXISTS (SELECT 1 FROM ${T('principal', 'lotes_series_comp')} x WHERE x.LOTE_SERIE = ls.CODIGO)`,
      [produto, nome, lotes.length ? lotes : [0]]).catch(() => {});
    }
    await u.sql(`DELETE FROM ${T('principal', 'pro_comp_cod_barras')} WHERE ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'pro_comp')} WHERE ORDEM IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'fotos_separacao')} WHERE TIPO_PEDIDO = 'C' AND ORCAMENTO_ID IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('xlog', 'separacao_ocorrencia')} WHERE TIPO_PEDIDO = 'C' AND ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('xlog', 'separacao_sessao')} WHERE TIPO_PEDIDO = 'C' AND ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [pedidos]);
  }
}

/** Chamada à API demo como outro colaborador (o util.api é sempre o usuário 1). */
async function apiComo(usuario, metodo, rota, corpo) {
  const { gerar, tokenAplicacao } = require('../token');
  const r = await fetch(u.API + rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', 'token-api-sax': await tokenAplicacao(), 'x-access-token': gerar(usuario) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const texto = await r.text();
  if (!r.ok) throw new Error(`${metodo} ${rota} -> ${r.status}: ${texto.slice(0, 300)}`);
  return texto ? JSON.parse(texto) : null;
}

/** Foto fictícia de avaria: desenho de uma caixa de papelão amassada (sem pessoas nem dados), em JPEG. */
async function fotoAvaria() {
  const sharp = require('sharp');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720">
    <rect width="960" height="720" fill="#d9d4cc"/><rect y="520" width="960" height="200" fill="#b9b2a6"/>
    <polygon points="210,250 640,230 760,330 330,360" fill="#c8964f"/>
    <polygon points="210,250 330,360 340,610 220,560" fill="#a8783a"/>
    <polygon points="330,360 760,330 750,600 520,560 455,600 340,610" fill="#b98546"/>
    <polyline points="455,600 470,500 520,560" fill="none" stroke="#7a5426" stroke-width="6"/>
    <polyline points="560,345 600,430 640,400 700,470" fill="none" stroke="#7a5426" stroke-width="5"/>
    <rect x="380" y="410" width="170" height="70" fill="#efe6d4" transform="rotate(-3 465 445)"/>
    <text x="395" y="455" font-family="Arial" font-size="30" fill="#555" transform="rotate(-3 465 445)">FRÁGIL</text>
    <ellipse cx="610" cy="640" rx="150" ry="22" fill="#9a9387" opacity=".6"/>
  </svg>`;
  const jpg = await sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer();
  return `data:image/jpeg;base64,${jpg.toString('base64')}`;
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'empresa_parametros'))) return 'sem empresa_parametros';
  await limpar();

  // Marcos Antunes confere (028.09) mas não troca o setor (sem 028.10); Carla e Rafael ficam sem a 028.09
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = ? AND OPCOES IN ('028.09', '028.10')`, [RECEBEDOR]);
  await u.inserir('principal', 'permissoes', [{ VENDEDOR: RECEBEDOR, OPCOES: '028.09', SINCRONIZADO: 0 }]);
  // Conferência com a quantidade do pedido à vista (a às cegas é ligada só nos prints que a mostram)
  await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET conferencia_cega_compra = 'N' WHERE empresa_id = 1`).catch(() => {});

  const codigos = {};
  for (const p of PEDIDOS) {
    const total = Math.round(p.itens.reduce((s, [, , q, v]) => s + q * v, 0) * 100) / 100;
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_comp')} SET FILIAL = 1, FORNECEDOR = ?, FORMA_PAGAMENTO = 3, QTDE_PGTO = 1, PRIMEIRO_PGTO = 28,
        INTERVALO_PGTO = 0, TOTAL_PRODUTOS = ?, TOTAL_GERAL = ?, DATA_CADASTRO = ?, DATA_PEDIDO = ?, DATA_RECEB = ?, COMPRADOR = ?, SITUACAO = 'AI', SETOR = 1,
        SIT_SEPAR = 'N', NUMERO_PEDIDO_FORNECEDOR = ?, OBSERVACOES = '', OBSERVACOES2 = '', IDENTIFICACAO_INTERNA = ?`,
    [p.fornecedor, total, total, u.dia(p.previsao - 8), u.dia(p.previsao - 8), u.dia(p.previsao), COMPRADOR, p.pedidoFornecedor, MARCA]);
    codigos[p.chave] = r.insertId;
    await u.inserir('principal', 'pro_comp', p.itens.map(([produto, unidade, quantidade, unitario], i) => ({
      ORDEM: r.insertId, SEQUENCIA: i + 1, PRODUTO: produto, UNIDADE: unidade, ITEM_UNID: 1, FATOR_QTDE: 1, FATOR_VAL: 1, QUANTIDADE: quantidade,
      QTDE_MOV: 0, QTDE_SEPARADA: 0, UNITARIO: unitario, DESCONTO: 0, APROVADO: 'A',
    })));
  }
  await u.inserir('principal', 'pro_comp_cod_barras', [{ PRODUTO: 9062, ORCAMENTO: codigos.norte, COD_BARRAS: CAIXA_LAMPADA, UNIDADE: 'CX', SEQUENCIA: 2 }]);

  const foto = await fotoAvaria();
  // Pasta das fotos (parametros.FOTOS): copiar_catalogos.sh a deixa vazia; no demo, uma pasta temporária da máquina
  const [param] = await u.sql(`SELECT CAST(FOTOS AS CHAR) f FROM ${T('principal', 'parametros')}`);
  if (!param || !String(param.f || '').trim()) {
    await u.sql(`UPDATE ${T('principal', 'parametros')} SET FOTOS = ?`, [require('path').join(require('os').tmpdir(), 'saxweb-demo', 'fotos')]);
  }
  // Ferragens Âncora: Marcos conferiu prego e parte das buchas pelo aplicativo, registrou avaria com foto e salvou
  const ancora = codigos.ancora;
  let s = await apiComo(RECEBEDOR, 'POST', `/conferencia_recebimento/${ancora}/iniciar`, { origem: 'APLICATIVO', estacao: 'Galaxy A54', versao_app: '2.5.0' });
  await apiComo(RECEBEDOR, 'PUT', `/conferencia_recebimento/${ancora}`, { sessao_id: s.sessao_id, itens: [{ sequencia: 1, quantidade: 50, lotes: [] }, { sequencia: 2, quantidade: 8, lotes: [] }], leituras: 14, encerrar: false });
  await apiComo(RECEBEDOR, 'POST', `/conferencia_recebimento/${ancora}/fotos`, { sessao_id: s.sessao_id, sequencia: 2, descricao: '2 pacotes rasgados, buchas soltas na caixa', fotos: [foto] });

  // Hidrotec: uma leitura do tubo de 40 mm, que não está no pedido (a API grava como "fora do pedido")
  const hid = codigos.hidrotec;
  s = await apiComo(RECEBEDOR, 'POST', `/conferencia_recebimento/${hid}/iniciar`, { origem: 'APLICATIVO', estacao: 'Galaxy A54', versao_app: '2.5.0' });
  await apiComo(RECEBEDOR, 'POST', `/conferencia_recebimento/${hid}/ocorrencias`, { sessao_id: s.sessao_id, ocorrencias: [{
    tipo: 'NAO_ENCONTRADO', codigo_lido: '108', produto: 0, sequencia: 0, quantidade_pedido: 0, quantidade_conferida: 0, fator: 1,
    mensagem: '108: código não encontrado.', data_hora: `${u.dia(0)} 08:12:00` }] });
  await apiComo(RECEBEDOR, 'POST', `/conferencia_recebimento/${hid}/cancelar`, { sessao_id: s.sessao_id, leituras: 1 });

  // Cimentex: conferido e encerrado (faltaram 4 sacos de argamassa)
  const cim = codigos.cimentex;
  s = await apiComo(RECEBEDOR, 'POST', `/conferencia_recebimento/${cim}/iniciar`, { origem: 'APLICATIVO', estacao: 'Galaxy A54', versao_app: '2.5.0' });
  await apiComo(RECEBEDOR, 'PUT', `/conferencia_recebimento/${cim}`, { sessao_id: s.sessao_id, itens: [{ sequencia: 1, quantidade: 60, lotes: [] }, { sequencia: 2, quantidade: 26, lotes: [] }], leituras: 86, encerrar: true });

  if (ctx.contagem) ctx.contagem['conferência do recebimento'] = PEDIDOS.length;
  return `pedidos ${Object.entries(codigos).map(([k, v]) => `${k} ${v}`).join(', ')}`;
}

module.exports = { gerar, limpar, MARCA };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) { await limpar(); console.log('Conferência do recebimento: dados apagados.'); return; }
    await u.prepararApi();
    console.log(`Conferência do recebimento: ${await gerar()}`);
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
