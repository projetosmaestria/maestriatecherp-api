// Ordem de faturamento: faturar e estornar pelo SAX Web (20/12/2026, docs/ordem_faturamento/02_faturar_estornar.md).
// Três ordens na empresa 1, pela API:
//   - "em aberto com vários pedidos": três pedidos aprovados de clientes diferentes; o da Pinturas Arco-Íris não tem os
//     produtos separados (a transação fatura só o separado), então fica de fora na prévia e vira pendência no faturar;
//   - "contrato": um contrato de serviços aprovado (com os títulos das parcelas gerados na aprovação), na série de
//     serviço, com a parcela do mês seguinte (o vencimento dos contratos da ordem): a nota liga o título já existente;
//   - "faturada para estornar": dois pedidos aprovados, faturados pela própria API (POST /ordem_faturamento/:id/faturar,
//     sem transmitir: as notas ficam com a NF-e não transmitida e podem ser excluídas).
// O colaborador 3 recebe só Acessar e Visualizar/imprimir (330.01/330.09), para o aviso de "Faturar" sem permissão.
// Reexecutável: cada ordem é achada pela marca nas observações dos pedidos e não é criada de novo.
// Sozinho: node demo/dados/ordem_faturamento_faturar.js   (API demo no ar; DEMO_API=http://localhost:3044 para outra porta)
const u = require('./util');
const { finalizar } = require('./pedidos_venda');

const MARCA = 'Demo: ordem de faturamento';
const arred = (v) => Math.round(v * 100) / 100;
const somaDias = (data, n) => { const d = new Date(data + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
const mesSeguinte = () => { const d = new Date(u.dia(0) + 'T12:00:00'); d.setDate(1); d.setMonth(d.getMonth() + 1); return `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };

/** Pedido de venda aprovado (como faturar_varios_pedidos.js): itens [produto, quantidade, preço], separados ou não. */
async function pedido(chave, cliente, vendedor, itens, { separado = true } = {}) {
  const T = u.T;
  const obs = `${MARCA} ${chave}`;
  const [existe] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE OBSERVACOES = ?`, [obs]);
  if (existe) return { codigo: existe.CODIGO, novo: false };
  const [setor] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'setores')} ORDER BY TRIM(NOME) = 'Loja' DESC, CODIGO LIMIT 1`);
  const [cli] = await u.sql(`SELECT ENDERECO, NUMERO, BAIRRO, CIDADE, ESTADO, CEP, TRIM(APELIDO) APELIDO FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [cliente]);
  const c = cli || {};
  const cadastro = u.dia(-3);
  const total = arred(itens.reduce((s, [, q, p]) => s + q * p, 0));
  const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = '1', FILIAL = 1, CLIENTE = ?, VENDEDOR = ?, SITUACAO = 'EA', STATUS = 1,
      DATA_CADASTRO = ?, HORA_CADASTRO = '10:00:00', DATA_VALIDADE = ?, PREVISAO_ENTREGA = ?, FORMA_PAGAMENTO = 2, TIPO_PEDIDO = 1,
      QTDE_PARCELAS = 1, DIAS_PRIMEIRA = 30, INTERVALO_PARCELAS = 0, TOTAL_PRODUTOS = ?, DESC_PROD = 0, VALOR_FRETE = 0, TOTAL_GERAL = ?,
      VAL_PROD_MANIP = ?, FRETE = 'S', ENDERECO_CLI = ?, NUMERO_CLI = ?, BAIRRO_CLI = ?, CIDADE_CLI = ?, ESTADO_CLI = ?, CEP_CLI = ?,
      CONTATO = ?, LIG_ID_USUARIO = ?, SIT_SEPAR = 'I', OBSERVACOES = ?, OBSERVACOES2 = '', SETOR = ?, TRANSACAO = 1`,
  [cliente, vendedor, cadastro, somaDias(cadastro, 15), somaDias(cadastro, 7), total, total, total,
    c.ENDERECO || '', c.NUMERO || '', c.BAIRRO || '', c.CIDADE || '', c.ESTADO || '', c.CEP || '', c.APELIDO || '', vendedor, obs, setor ? setor.CODIGO : 0]);
  const codigo = r.insertId;
  await u.inserir('principal', 'pro_orca', itens.map(([produto, quantidade, preco], i) => ({
    ORCAMENTO: codigo, SEQUENCIA: i + 1, PRODUTO: produto, UNIDADE: 'UN', SETOR_ESTOQUE_ID: setor ? setor.CODIGO : 0, ITEM_UNID: 1, FATOR_QTDE: 1,
    FATOR_VAL: 1, QUANTIDADE: quantidade, QTDE_SEPARADA: separado ? quantidade : 0, UNITARIO: preco, UNIT_ORIG: preco, PRECO_TABELA: preco, DESCONTO: 0,
    TOTAL_LIQ: arred(quantidade * preco), APROVADO: 'P',
  })));
  await u.inserir('principal', 'par_orca', [{ ORCAMENTO: codigo, PARCELA: 1, VENCIMENTO: somaDias(cadastro, 30), TIPO_RECEB: 2, FATURADO: 'N', VALOR: total }]);
  await u.inserir('principal', 'vend_orca', [{ ORCAMENTO: codigo, VENDEDOR: vendedor, SEQ: 1, COMISSIONADO: 'S' }]);
  await finalizar(codigo, { indice: codigo - 1, forma: 2, cadastro });
  return { codigo, novo: true };
}

/** Contrato de serviços aprovado pela API (títulos das parcelas gerados na aprovação). */
async function contrato(cliente, plano) {
  const T = u.T;
  const obs = `${MARCA} contrato`;
  const [existe] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE TIPO = '4' AND OBSERVACOES = ?`, [obs]);
  if (existe) return existe.CODIGO;
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET CRIAR_PARCELA_APROVAR_CONTRATO = 'S' WHERE FILIAL = 1`);
  const [setor] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'setores')} ORDER BY CODIGO LIMIT 1`);
  const corpo = {
    tipo: 4, filial_id: 1, cliente_id: cliente, vendedor_id: 2, setor_id: setor.CODIGO, status: 0, inicio_vigencia: u.dia(-40), fim_vigencia: u.dia(320),
    periodicidade: 'M', dia_vencimento: 15, dia_limite: 0, observacoes: obs, transacao_id: 19,
    servicos: [{ sequencia: 1, servico: 9, quantidade: 1, unitario: 980, desconto: 0 }], parcelas: [],
  };
  const r = await u.api('POST', '/pedidos_venda', corpo);
  const p = await u.api('POST', '/pedidos_venda/contratos/parcelas', {
    inicio: corpo.inicio_vigencia, fim: corpo.fim_vigencia, periodicidade: 'M', dia: 15, dia_limite: 0, valor: r.total_geral, tipo_receb: 2, filial: 1,
  });
  await u.api('PUT', `/pedidos_venda/${r.codigo}`, { parcelas: p.parcelas });
  await u.api('POST', `/pedidos_venda/${r.codigo}/contrato/aprovar`, { plano });
  return r.codigo;
}

/** Ordem já criada com estes pedidos (para não repetir). */
async function ordemDe(pedidos) {
  const [o] = await u.sql(`SELECT ORDEM_FATUR o FROM ${u.T('principal', 'cad_orca')} WHERE CODIGO IN (?) AND ORDEM_FATUR > 0 LIMIT 1`, [pedidos]);
  return o ? Number(o.o) : 0;
}

async function criarOrdem(corpo) {
  const pedidos = corpo.pedidos.map((p) => p.codigo);
  const ja = await ordemDe(pedidos);
  if (ja) return { codigo: ja, nova: false };
  const r = await u.api('POST', '/ordem_faturamento', { empresa: 1, tipo: 'todos', agrupar: 'N', ...corpo });
  return { codigo: Number(r.codigo_real || u.idDe(r, 'codigo_real')), id: r.codigo, nova: true };
}

async function esperarFim(id) {
  for (let i = 0; i < 120; i++) {
    await new Promise((ok) => setTimeout(ok, 1000));
    const a = await u.api('GET', `/ordem_faturamento/${encodeURIComponent(id)}/andamento`);
    if (!a.em_execucao && a.ultima && a.ultima.situacao !== 'P') return a.ultima;
  }
  return null;
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  const [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE RECEITA_DESPESA = 'R' ORDER BY CODIGO DESC LIMIT 1`);
  const [item] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'lista_servicos')} WHERE CODIGO_SERVICO LIKE '14.0%' ORDER BY CODIGO LIMIT 1`).catch(() => []);
  const vencimento = mesSeguinte();
  let qtd = 0;

  // 1. Em aberto com vários pedidos (um sem os produtos separados: pendência)
  const a1 = await pedido('A1', 39, 2, [[4, 6, 21.9], [17, 10, 12.9]]);
  const a2 = await pedido('A2', 15, 4, [[18, 12, 9.9]]);
  const a3 = await pedido('A3 (sem separar)', 14, 5, [[21, 3, 39.9]], { separado: false });
  const o1 = await criarOrdem({ transacao: 1, serie: 1, plano: plano.CODIGO, venc_contrato: vencimento, pedidos: [a1, a2, a3].map((p) => ({ codigo: p.codigo, desconto: 0 })) });
  if (o1.nova) qtd++;

  // 2. Contrato de serviços com a parcela do mês seguinte (série de serviço SV na transação de prestação de serviços)
  await u.sql(`UPDATE ${T('principal', 'transacoes')} SET SERIE1 = 32 WHERE CODIGO = 19 AND FILIAL = 1 AND IFNULL(SERIE1, 0) = 0`);
  const ct = await contrato(5, plano.CODIGO);
  const o2 = await criarOrdem({ transacao: 19, serie: 32, plano: plano.CODIGO, venc_contrato: vencimento, item_servico: item ? item.CODIGO : 0, pedidos: [{ codigo: ct, desconto: 0 }] });
  if (o2.nova) qtd++;

  // 3. Faturada (para estornar): dois pedidos faturados pela própria ordem
  const f1 = await pedido('F1', 16, 2, [[15, 2, 59.9]]);
  const f2 = await pedido('F2', 18, 4, [[27, 4, 32.5], [4, 3, 21.9]]);
  const o3 = await criarOrdem({ transacao: 1, serie: 1, plano: plano.CODIGO, venc_contrato: vencimento, pedidos: [f1, f2].map((p) => ({ codigo: p.codigo, desconto: 0 })) });
  if (o3.nova) qtd++;
  // Nova, ou estornada num teste anterior: fatura de novo pela própria ordem
  const [s3] = await u.sql(`SELECT SITUACAO FROM ${T('principal', 'ordens_fatur')} WHERE CODIGO = ?`, [o3.codigo]);
  if (s3 && s3.SITUACAO === 'A') {
    await u.api('POST', `/ordem_faturamento/${o3.codigo}/faturar`, {});
    const fim = await esperarFim(o3.codigo);
    if (!fim || fim.situacao_ordem !== 'F') ctx.avisos.push(`Ordem de faturamento: a ordem ${o3.codigo} não ficou faturada (${fim ? JSON.stringify(fim.pendencias) : 'sem resposta'}).`);
  }
  // Colaborador 3 consulta e imprime as ordens, mas não fatura nem estorna (print do "Acesso Negado")
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (3, '330.01'), (3, '330.09')`);
  ctx.contagem['ordens de faturamento (faturar/estornar)'] = qtd;
  return { qtd, ordens: { aberta: o1.codigo, contrato: o2.codigo, faturada: o3.codigo } };
}

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    const r = await gerar(ctx);
    console.log(`Ordem de faturamento: ${r.qtd} ordem(ns) criada(s):`, r.ordens);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, pedido, criarOrdem, esperarFim, MARCA };
