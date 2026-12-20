// Ordem de faturamento de recebimentos e Cancelar (20/12/2026, docs/ordem_faturamento/03_recebimentos_cancelar.md).
// Na empresa 1, pela API (dados fictícios):
//   - "recebimentos em aberto": contrato de serviços de um cliente com os títulos das parcelas gerados na aprovação; os
//     dois primeiros recebidos (baixa fictícia) e o terceiro em aberto. A ordem liga as três parcelas: a prévia mostra
//     duas notas (uma por título recebido) e o terceiro fica de fora ("ainda não foi recebido");
//   - "recebimentos faturada": outro contrato, com o responsável financeiro e a ordem com o destinatário "responsável
//     financeiro", com dois títulos recebidos faturados pela própria API. Uma NFS-e fica como já cancelada no órgão
//     (situação fictícia: no demo não há prefeitura nem SysNF de NFS-e) e a outra não transmitida: o Cancelar da ordem
//     cancela a primeira só no SAX e lista a segunda (use Estornar);
//   - "pedidos para cancelar": dois pedidos de produtos faturados pela ordem na série "Pe" (modelo 00, sem documento
//     eletrônico): o Cancelar cancela as duas notas só no SAX e a ordem fica cancelada;
//   - "recebimento com produtos": pedido de produtos aprovado, com o título da parcela recebido (baixa fictícia), numa
//     ordem de recebimentos em aberto com a transação 21 (produtos e serviços) e a série "Pe" (sem documento eletrônico):
//     a prévia mostra a nota com o produto no valor do título, sem movimentar o estoque.
// Nada é transmitido nem cancelado em órgão nenhum. Reexecutável (marcas nas observações dos pedidos).
// Sozinho: node demo/dados/ordem_faturamento_recebimentos.js   (API demo no ar; DEMO_API=http://localhost:3045 para outra porta)
const u = require('./util');
const { finalizar } = require('./pedidos_venda');

const MARCA = 'Demo: ordem de recebimentos';
const arred = (v) => Math.round(v * 100) / 100;
const somaDias = (data, n) => { const d = new Date(data + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };

/** Contrato de serviços aprovado pela API, com as parcelas mensais e os títulos gerados na aprovação. */
async function contrato(chave, cliente, plano, valor) {
  const T = u.T;
  const obs = `${MARCA} ${chave}`;
  const [existe] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE TIPO = '4' AND OBSERVACOES = ?`, [obs]);
  if (existe) return existe.CODIGO;
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET CRIAR_PARCELA_APROVAR_CONTRATO = 'S' WHERE FILIAL = 1`);
  const [setor] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'setores')} ORDER BY CODIGO LIMIT 1`);
  const corpo = {
    tipo: 4, filial_id: 1, cliente_id: cliente, vendedor_id: 2, setor_id: setor.CODIGO, status: 0, inicio_vigencia: u.dia(-75), fim_vigencia: u.dia(200),
    periodicidade: 'M', dia_vencimento: 10, dia_limite: 0, observacoes: obs, transacao_id: 19,
    servicos: [{ sequencia: 1, servico: 9, quantidade: 1, unitario: valor, desconto: 0 }], parcelas: [],
  };
  const r = await u.api('POST', '/pedidos_venda', corpo);
  const p = await u.api('POST', '/pedidos_venda/contratos/parcelas', {
    inicio: corpo.inicio_vigencia, fim: corpo.fim_vigencia, periodicidade: 'M', dia: 10, dia_limite: 0, valor: r.total_geral, tipo_receb: 2, filial: 1,
  });
  await u.api('PUT', `/pedidos_venda/${r.codigo}`, { parcelas: p.parcelas });
  await u.api('POST', `/pedidos_venda/${r.codigo}/contrato/aprovar`, { plano });
  return r.codigo;
}

/** As primeiras parcelas do contrato com o título (CODIGO da par_orca e do ct_receb). */
async function parcelas(contratoCodigo, n) {
  return u.sql(`SELECT PO.CODIGO parcela, CR.CODIGO titulo, CR.VALOR, IFNULL(CR.VALOR_PAGO, 0) pago, IFNULL(PO.ORDEM_FATUR, 0) ordem
    FROM ${u.T('principal', 'par_orca')} PO JOIN ${u.T('financeiro', 'ct_receb')} CR ON CR.PARCELA_ID = PO.CODIGO
    WHERE PO.ORCAMENTO = ? ORDER BY PO.PARCELA, CR.CODIGO LIMIT ?`, [contratoCodigo, n]);
}

/** Baixa fictícia do título (recebido há alguns dias, valor cheio ou parcial). */
async function receber(titulo, valor, dias) {
  await u.sql(`UPDATE ${u.T('financeiro', 'ct_receb')} SET VALOR_PAGO = ?, DATA_PGTO = ? WHERE CODIGO = ? AND IFNULL(VALOR_PAGO, 0) = 0`, [valor, u.dia(-dias), titulo]);
}

/** Pedido de produtos aprovado e separado (como ordem_faturamento_faturar.js). */
async function pedido(chave, cliente, vendedor, itens) {
  const T = u.T;
  const obs = `${MARCA} ${chave}`;
  const [existe] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE OBSERVACOES = ?`, [obs]);
  if (existe) return existe.CODIGO;
  const [setor] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'setores')} ORDER BY TRIM(NOME) = 'Loja' DESC, CODIGO LIMIT 1`);
  const [c] = await u.sql(`SELECT ENDERECO, NUMERO, BAIRRO, CIDADE, ESTADO, CEP, TRIM(APELIDO) APELIDO FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [cliente]);
  const cadastro = u.dia(-3);
  const total = arred(itens.reduce((s, [, q, p]) => s + q * p, 0));
  const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = '1', FILIAL = 1, CLIENTE = ?, VENDEDOR = ?, SITUACAO = 'EA', STATUS = 1,
      DATA_CADASTRO = ?, HORA_CADASTRO = '10:00:00', DATA_VALIDADE = ?, PREVISAO_ENTREGA = ?, FORMA_PAGAMENTO = 2, TIPO_PEDIDO = 1,
      QTDE_PARCELAS = 1, DIAS_PRIMEIRA = 30, INTERVALO_PARCELAS = 0, TOTAL_PRODUTOS = ?, DESC_PROD = 0, VALOR_FRETE = 0, TOTAL_GERAL = ?,
      VAL_PROD_MANIP = ?, FRETE = 'S', ENDERECO_CLI = ?, NUMERO_CLI = ?, BAIRRO_CLI = ?, CIDADE_CLI = ?, ESTADO_CLI = ?, CEP_CLI = ?,
      CONTATO = ?, LIG_ID_USUARIO = ?, SIT_SEPAR = 'I', OBSERVACOES = ?, OBSERVACOES2 = '', SETOR = ?, TRANSACAO = 1`,
  [cliente, vendedor, cadastro, somaDias(cadastro, 15), somaDias(cadastro, 7), total, total, total,
    (c || {}).ENDERECO || '', (c || {}).NUMERO || '', (c || {}).BAIRRO || '', (c || {}).CIDADE || '', (c || {}).ESTADO || '', (c || {}).CEP || '', (c || {}).APELIDO || '', vendedor, obs, setor ? setor.CODIGO : 0]);
  const codigo = r.insertId;
  await u.inserir('principal', 'pro_orca', itens.map(([produto, quantidade, preco], i) => ({
    ORCAMENTO: codigo, SEQUENCIA: i + 1, PRODUTO: produto, UNIDADE: 'UN', SETOR_ESTOQUE_ID: setor ? setor.CODIGO : 0, ITEM_UNID: 1, FATOR_QTDE: 1,
    FATOR_VAL: 1, QUANTIDADE: quantidade, QTDE_SEPARADA: quantidade, UNITARIO: preco, UNIT_ORIG: preco, PRECO_TABELA: preco, DESCONTO: 0,
    TOTAL_LIQ: arred(quantidade * preco), APROVADO: 'P',
  })));
  await u.inserir('principal', 'par_orca', [{ ORCAMENTO: codigo, PARCELA: 1, VENCIMENTO: somaDias(cadastro, 30), TIPO_RECEB: 2, FATURADO: 'N', VALOR: total }]);
  await u.inserir('principal', 'vend_orca', [{ ORCAMENTO: codigo, VENDEDOR: vendedor, SEQ: 1, COMISSIONADO: 'S' }]);
  await finalizar(codigo, { indice: codigo - 1, forma: 2, cadastro });
  return codigo;
}

async function criarOrdem(corpo, chaveExistente) {
  if (chaveExistente) return { codigo: chaveExistente, nova: false };
  const d = new Date(u.dia(0) + 'T12:00:00');
  const venc = `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  const r = await u.api('POST', '/ordem_faturamento', { empresa: 1, agrupar: 'N', venc_contrato: venc, ...corpo });
  return { codigo: Number(r.codigo_real || u.idDe(r, 'codigo_real')), nova: true };
}

async function esperarFim(id) {
  for (let i = 0; i < 120; i++) {
    await new Promise((ok) => setTimeout(ok, 1000));
    const a = await u.api('GET', `/ordem_faturamento/${encodeURIComponent(id)}/andamento`);
    if (!a.em_execucao && a.ultima && a.ultima.situacao !== 'P') return a.ultima;
  }
  return null;
}

async function faturarSeAberta(ordem, ctx) {
  const [s] = await u.sql(`SELECT SITUACAO FROM ${u.T('principal', 'ordens_fatur')} WHERE CODIGO = ?`, [ordem]);
  if (!s || s.SITUACAO !== 'A') return;
  await u.api('POST', `/ordem_faturamento/${ordem}/faturar`, {});
  const fim = await esperarFim(ordem);
  if (!fim || !(fim.notas || []).length) ctx.avisos.push(`Ordem de recebimentos: a ordem ${ordem} não gerou notas (${fim ? JSON.stringify(fim.pendencias) : 'sem resposta'}).`);
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  const [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE RECEITA_DESPESA = 'R' ORDER BY CODIGO DESC LIMIT 1`);
  const [item] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'lista_servicos')} WHERE CODIGO_SERVICO LIKE '14.0%' ORDER BY CODIGO LIMIT 1`).catch(() => []);
  await u.sql(`UPDATE ${T('principal', 'transacoes')} SET SERIE1 = 32 WHERE CODIGO = 19 AND FILIAL = 1 AND IFNULL(SERIE1, 0) = 0`);
  let qtd = 0;

  // 1. Recebimentos em aberto: três parcelas, duas recebidas (uma em parte)
  const ca = await contrato('A', 7, plano.CODIGO, 640);
  const pa = await parcelas(ca, 3);
  await receber(pa[0].titulo, pa[0].VALOR, 20);
  await receber(pa[1].titulo, arred(pa[1].VALOR - 40), 5);
  const oa = await criarOrdem({ tipo: 'recebimentos', transacao: 19, serie: 32, plano: plano.CODIGO, item_servico: item ? item.CODIGO : 0, parcelas: pa.map((p) => p.parcela) }, Number(pa[0].ordem) || 0);
  if (oa.nova) qtd++;

  // 2. Recebimentos faturada, com o responsável financeiro: uma NFS-e "já cancelada no órgão" e outra não transmitida
  const cb = await contrato('B', 9, plano.CODIGO, 450);
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET CODIGO_RESPONSAVEL_FINANCEIRO = 11 WHERE CODIGO = ? AND IFNULL(CODIGO_RESPONSAVEL_FINANCEIRO, 0) = 0`, [cb]).catch(() => null);
  const pb = await parcelas(cb, 2);
  for (const [i, p] of pb.entries()) await receber(p.titulo, p.VALOR, 30 - i * 10);
  const ob = await criarOrdem({ tipo: 'recebimentos', transacao: 19, serie: 32, plano: plano.CODIGO, item_servico: item ? item.CODIGO : 0, destinatario: 'RESPONSAVEL', parcelas: pb.map((p) => p.parcela) }, Number(pb[0].ordem) || 0);
  if (ob.nova) qtd++;
  await faturarSeAberta(ob.codigo, ctx);
  const [primeira] = await u.sql(`SELECT MIN(FATUR) f FROM ${T('principal', 'fatur_ordem')} WHERE ORDEM = ?`, [ob.codigo]);
  if (primeira && primeira.f) {
    await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET SITUACAO_NFSE = 'C', ULT_MOTIVO_NFSE = 'Cancelamento homologado (situação fictícia do demo)' WHERE CODIGO = ? AND IFNULL(CANCELADA, 'N') <> 'S' AND IFNULL(SITUACAO_NFSE, 'N') IN ('', 'N')`, [primeira.f]);
  }

  // 3. Pedidos de produtos faturados na série "Pe" (sem documento eletrônico), para o Cancelar completo
  await u.sql(`UPDATE ${T('principal', 'transacoes')} SET SERIE2 = 3 WHERE CODIGO = 1 AND FILIAL = 1 AND IFNULL(SERIE2, 0) = 0 AND SERIE1 <> 3`);
  const p1 = await pedido('C1', 16, 2, [[15, 1, 59.9]]);
  const p2 = await pedido('C2', 18, 4, [[27, 2, 32.5]]);
  const [jaC] = await u.sql(`SELECT ORDEM_FATUR o FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (?, ?) AND ORDEM_FATUR > 0 LIMIT 1`, [p1, p2]);
  const oc = await criarOrdem({ tipo: 'todos', transacao: 1, serie: 3, plano: plano.CODIGO, pedidos: [p1, p2].map((c) => ({ codigo: c, desconto: 0 })) }, jaC ? Number(jaC.o) : 0);
  if (oc.nova) qtd++;
  await faturarSeAberta(oc.codigo, ctx);

  // 4. Recebimento com produtos: título da parcela do pedido recebido, ordem de recebimentos em aberto
  const pd = await pedido('D1', 4, 2, [[15, 2, 80], [27, 1, 45]]);
  const [par] = await u.sql(`SELECT CODIGO, VALOR, IFNULL(ORDEM_FATUR, 0) ordem FROM ${T('principal', 'par_orca')} WHERE ORCAMENTO = ? ORDER BY PARCELA LIMIT 1`, [pd]);
  const [tit] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_receb')} WHERE PARCELA_ID = ? LIMIT 1`, [par.CODIGO]);
  if (!tit) {
    const [padrao] = await u.sql(`SELECT TIPO_RECEBIMENTO t, DEPART d FROM ${T('financeiro', 'ct_receb')} WHERE IFNULL(TIPO_RECEBIMENTO, 0) > 0 ORDER BY CODIGO DESC LIMIT 1`);
    await u.inserir('financeiro', 'ct_receb', [{
      FILIAL: 1, DOCUMENTO: `REC-PROD-${pd}`, CLIENTE: 4, VALOR: Number(par.VALOR), VENCIMENTO: u.dia(10), HISTORICO: `(Contr./Ped.: ${pd}) recebimento antecipado (demonstração)`,
      DATA_LANCAMENTO: u.dia(-3), CHAVE_MVTO: 0, PARCELA: 1, PARCELA_ID: par.CODIGO, VALOR_PAGO: Number(par.VALOR), DATA_PGTO: u.dia(-2), PROVISAO: 'N',
      DESCONTO: 0, JUROS: 0, ACRESCIMO: 0, AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0, CENTRO_CUSTO: plano.CODIGO, TIPO_RECEBIMENTO: padrao ? padrao.t : 0, DEPART: padrao ? padrao.d : 0,
      COMPETENCIA: `${u.dia(-3).slice(5, 7)}/${u.dia(-3).slice(0, 4)}`,
    }]);
  }
  // Transação 21 (produtos e serviços: a ordem de recebimentos só aceita transação com serviços) com a série "Pe"
  await u.sql(`UPDATE ${T('principal', 'transacoes')} SET SERIE2 = 3 WHERE CODIGO = 21 AND FILIAL = 1 AND IFNULL(SERIE2, 0) = 0 AND SERIE1 <> 3`);
  const od = await criarOrdem({ tipo: 'recebimentos', transacao: 21, serie: 3, plano: plano.CODIGO, parcelas: [par.CODIGO] }, Number(par.ordem) || 0);
  if (od.nova) qtd++;

  // Colaborador 3: consulta, mas não cancela (print do "Acesso Negado" do Cancelar)
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (3, '330.01'), (3, '330.09')`);
  ctx.contagem['ordens de faturamento (recebimentos/cancelar)'] = qtd;
  return { qtd, ordens: { recebimentos_aberta: oa.codigo, recebimentos_faturada: ob.codigo, pedidos_cancelar: oc.codigo, recebimento_produtos: od.codigo } };
}

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    const r = await gerar(ctx);
    console.log(`Ordem de recebimentos e cancelar: ${r.qtd} ordem(ns) criada(s):`, r.ordens);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
