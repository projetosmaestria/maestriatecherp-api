// Contábil e Escrita > SPED > Estoque do bloco K, empresa 1 (dados fictícios):
//   - bloco K ligado nos parâmetros da empresa e um produto com o "Tipo no SPED" informado;
//   - 3 meses atrás: pelo inventário encerrado (o do ressarcimento de ST), aberto;
//   - 2 meses atrás: fechado e transmitido, com três saldos diferentes dos de hoje (viram correções no mês seguinte);
//   - mês passado: fechado, no leiaute completo, com uma correção no arquivo, a produção do mês (duas ordens encerradas com
//     entrada e consumo, uma em andamento, uma encerrada sem entrada e as da Amplisign, de fora pelo tipo do produto) e uma
//     reclassificação.
// Reexecutável: mês que já existe não é refeito.
const u = require('./util');
const { comRotina } = require('./lotes_series');

const URL = '/contabil_estoque_sped';
const P = (t) => u.T('principal', t);
const tolerar = { tolerar: true };
const mesAtras = (n) => { const [a, m] = u.dia(0).split('-').map(Number); const t = a * 12 + m - 1 - n; return { ano: Math.floor(t / 12), mes: (t % 12) + 1 }; };

async function apurar(m, origem) {
  const [ja] = await u.sql(`SELECT ID FROM ${P('sped_estoque_apuracao')} WHERE FILIAL = 1 AND ANO = ? AND MES = ?`, [m.ano, m.mes]);
  if (ja) return null;
  const r = await u.api('POST', `${URL}/apurar`, { filial: 1, ...m, origem }, tolerar);
  return r && r.codigo ? r.codigo : null;
}

/** Geração transmitida do mês, só com o resumo do bloco K; e três saldos como estavam "na época". */
async function transmitir(id, { ano, mes }) {
  const [a] = await u.sql(`SELECT DATE_FORMAT(DATA_FECHAMENTO, '%Y-%m-%d %H:%i:%s') fechada, ITENS itens FROM ${P('sped_estoque_apuracao')} WHERE ID = ?`, [id]);
  const inicio = `${ano}-${String(mes).padStart(2, '0')}-01`;
  const fim = new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);
  await u.inserir('principal', 'sped_geracao', [{
    FILIAL: 1, ANO: ano, MES: mes, DT_INI: inicio, DT_FIN: fim, FINALIDADE: '0', PERFIL: 'A', COD_VER: '020', OPCOES: '{}', LIG_ID_USUARIO: 1, DATA_INICIO: `${u.dia(-20)} 09:00:00`, DATA_FIM: `${u.dia(-20)} 09:01:00`,
    SITUACAO: 'T', DATA_TRANSMISSAO: `${u.dia(-20)} 10:00:00`, RECIBO: 'DEMO-BLOCO-K', TOTAIS: JSON.stringify({ resumo: { blocoK: { apuracao: id, fechadaEm: a.fechada, leiaute: 'SALDOS', saldos: a.itens, negativos: 0, terceiros: 0, correcoes: 0 } } }),
  }]);
  const linhas = await u.sql(`SELECT ID, QUANTIDADE q FROM ${P('sped_estoque_saldo')} WHERE ID_APURACAO = ? AND TIPO_ESTOQUE = 'PROPRIO' AND QUANTIDADE > 20 ORDER BY PRODUTO LIMIT 3`, [id]);
  for (const [i, l] of linhas.entries()) await u.sql(`UPDATE ${P('sped_estoque_saldo')} SET QUANTIDADE = ? WHERE ID = ?`, [Number(l.q) + [6, -10, 2.5][i], l.ID]);
}

/**
 * Produção do mês passado, pela rotina única de estoque: as ordens do PPCP do demo são gravadas prontas, sem movimento. As duas
 * primeiras encerradas no mês recebem a entrada e o consumo; as outras ficam sem entrada; uma em andamento, só com consumo.
 */
async function produzir({ ano, mes }) {
  const mesSql = `${ano}-${String(mes).padStart(2, '0')}`;
  const ordens = (campo, situacao) => u.sql(`SELECT o.CODIGO codigo, o.PRODUTO produto, o.QUANTIDADE quantidade, DATE_FORMAT(o.${campo}, '%Y-%m-%d') dia FROM ${u.T('producao', 'producoes')} o
    WHERE o.FILIAL = 1 AND o.SITUACAO = ? AND o.${campo} >= ? AND o.${campo} < DATE_ADD(?, INTERVAL 1 MONTH) AND EXISTS (SELECT 1 FROM ${u.T('producao', 'ajuste_empenho')} e WHERE e.PRODUCAO = o.CODIGO)
      AND NOT EXISTS (SELECT 1 FROM ${P('mvto_produtos')} m WHERE m.CHAVE_MVTO = o.CODIGO AND m.TIPO IN ('P', 'PU') AND m.LOTE_MONTAGEM_ID IS NULL) ORDER BY o.CODIGO`, [situacao, `${mesSql}-01`, `${mesSql}-01`]);
  const encerradas = await ordens('TERMINO', 'E');
  const [andamento] = await ordens('INICIO', 'A');
  const doPpcp = [...encerradas.slice(0, 3), andamento].filter(Boolean);
  if (doPpcp.length) await u.sql(`UPDATE ${u.T('publico', 'cad_prod')} SET TIPO_ITEM_SPED = 'PRODUTO_ACABADO' WHERE CODIGO IN (?)`, [doPpcp.map((o) => o.produto)]);
  for (const o of [...encerradas.slice(0, 2), andamento].filter(Boolean)) {
    const componentes = await u.sql(`SELECT e.PRODUTO produto, SUM(e.QUANTIDADE) quantidade FROM ${u.T('producao', 'ajuste_empenho')} e WHERE e.PRODUCAO = ? GROUP BY e.PRODUTO`, [o.codigo]);
    const base = { chave: Number(o.codigo), setor: 2, unidade: 'UN', dia: o.dia, complemento: `Ordem Produção: ${o.codigo}` };
    const doc = (item) => ({ item, documento: { tipo: 'PPCP', chave: Number(o.codigo), item } });
    await comRotina(async (estoque, opcoes) => {
      for (const [i, c] of componentes.entries()) await estoque.movimentar({ ...base, ...doc(i + 1), tipo: 'PU', entSai: 'S', produto: c.produto, quantidade: Number(c.quantidade) * (o === andamento ? 0.5 : 1) }, opcoes);
      if (o !== andamento) await estoque.movimentar({ ...base, ...doc(Number(o.codigo)), tipo: 'P', entSai: 'E', produto: o.produto, quantidade: Number(o.quantidade) }, opcoes);
    });
  }
}

async function gerar(ctx) {
  if (!(await u.existeTabela('principal', 'sped_estoque_apuracao'))) return void ctx.avisos.push('Estoque do bloco K: rode scripts_banco/script_sped_bloco_k.sql.');
  await u.sql(`UPDATE ${P('empresa_parametros')} SET sped_bloco_k = 'SALDOS' WHERE empresa_id = 1`);
  await u.sql(`UPDATE ${u.T('publico', 'cad_prod')} SET TIPO_ITEM_SPED = 'MERCADORIA_PARA_REVENDA' WHERE CODIGO = 1`);
  const [temProducao] = await u.sql(`SHOW COLUMNS FROM ${P('sped_estoque_apuracao')} LIKE 'LEIAUTE'`);
  if (temProducao) await produzir(mesAtras(1));
  else ctx.avisos.push('Estoque do bloco K: rode scripts_banco/script_sped_bloco_k_producao.sql para ver a produção.');
  await apurar(mesAtras(3), 'INVENTARIO');
  const anterior = await apurar(mesAtras(2), 'MOVIMENTOS');
  if (anterior) {
    await u.api('POST', `${URL}/${anterior}/fechar`, {}, tolerar);
    await transmitir(anterior, mesAtras(2));
  }
  if (temProducao) await u.sql(`UPDATE ${P('empresa_parametros')} SET sped_bloco_k = 'COMPLETO' WHERE empresa_id = 1`);
  const passado = await apurar(mesAtras(1), 'MOVIMENTOS');
  if (passado) {
    const { data = [] } = (await u.api('GET', `${URL}/${passado}/correcoes`, undefined, tolerar)) || {};
    if (data.length) await u.api('PUT', `${URL}/${passado}/correcoes`, { incluir: 'S', correcoes: [data[0].codigo] }, tolerar);
    const { ano, mes } = mesAtras(1);
    if (temProducao) await u.api('POST', `${URL}/${passado}/reclassificacoes`, { data: `${ano}-${String(mes).padStart(2, '0')}-18`, produto_origem: 2, produto_destino: 3, quantidade_origem: 4, quantidade_destino: 4 }, tolerar);
    await u.api('POST', `${URL}/${passado}/fechar`, {}, tolerar);
  }
  const [t] = await u.sql(`SELECT COUNT(*) meses, SUM(ITENS) itens, SUM(NEGATIVOS) negativos, SUM(CORRECOES) correcoes FROM ${P('sped_estoque_apuracao')} WHERE FILIAL = 1`);
  console.log(`   ${t.meses} meses apurados: ${t.itens} saldos, ${t.negativos} negativos e ${t.correcoes} diferenças em meses transmitidos`);
};

module.exports = { gerar };
