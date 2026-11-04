// Baixa de recebimentos com todas as espécies (Financeiro > Recebimentos > Baixar): prepara o cadastro que a baixa usa
// e grava pela própria API demo baixas de exemplo, para os prints e os testes:
//   - contas Pix (Banco do Brasil e Banco Inter com "Movimenta Pix", plano e centro do Pix);
//   - cartão de crédito parcelado pela loja (3x, 30 dias entre as parcelas) além dos cartões da conciliadora;
//   - tipo "Boleto bancário" com planos próprios de juros, multa e desconto (lançamentos à parte na conta);
//   - Rafael (3), sem supervisor: consulta e baixa recebimentos sem caixa aberto (conta Sicredi), sem as permissões de
//     desconto, juros, data e crédito (prints de "Acesso negado"); Juliana (4) baixa e estorna no caixa das entregas;
//   - baixas no caixa da loja (Demonstração): dinheiro + cheque + cartão com troco, crédito do cliente, Pix; na conta
//     (Rafael): cheque em carteira; e uma baixa estornada;
//   - agrupamento (AG-DEMO) e desmembramento (DM-DEMO-1..3) com baixas que levam junto os títulos originais.
// Reexecutável: as baixas de exemplo só são gravadas uma vez (marcadas no histórico com "[demo espécies]").
const u = require('./util');

const T = u.T;
const DEMONSTRACAO = 1;
const RAFAEL = 3;
const JULIANA = 4;
const MARCA = '[demo espécies]';
const PERMISSOES_RAFAEL = ['102.01', '102.08', '102.09', '102.14', '102.39', '141.07', '154.01'];
const PERMISSOES_JULIANA = ['102.01', '102.08', '102.09', '102.14', '102.39', '141.07', '154.01'];

async function permitir(usuario, lista) {
  const catalogo = new Set((await u.sql(`SELECT ITEM_IDX FROM ${T('principal', 'permissoes_funcoes')}`)).map((l) => l.ITEM_IDX));
  for (const p of lista.filter((x) => catalogo.has(x))) {
    const [ja] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = ? AND OPCOES = ?`, [usuario, p]);
    if (!ja) await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (?, ?)`, [usuario, p]);
  }
}

async function apiComo(usuario, metodo, rota, corpo, { tolerar = false } = {}) {
  const { gerar, tokenAplicacao } = require('../token');
  const r = await fetch(u.API + rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', 'token-api-sax': await tokenAplicacao(), 'x-access-token': gerar(usuario) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const texto = await r.text();
  let json; try { json = JSON.parse(texto); } catch { json = texto; }
  if (!r.ok) {
    const msg = `${metodo} ${rota} (usuário ${usuario}) -> ${r.status}: ${String(typeof json === 'string' ? json : JSON.stringify(json)).slice(0, 300)}`;
    if (tolerar) { u.falhas.push(msg); return null; }
    throw new Error(msg);
  }
  return json;
}

async function preparar() {
  const [planoPix] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND ATIVO = 'S' AND CODIGO IN (SELECT CENTRO_CUSTO FROM ${T('financeiro', 'ct_receb')}) ORDER BY CODIGO LIMIT 1`);
  const [juros] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE ATIVO = 'S' AND NOME LIKE 'Juros recebidos%' LIMIT 1`);
  const [desconto] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE ATIVO = 'S' AND NOME LIKE 'Descontos%' LIMIT 1`);
  const centro = 1;
  // Contas Pix
  await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} SET PIX = 'S', ID_PLANOFINANCEIRO_PIX = ?, ID_CENTROCUSTO_PIX = ? WHERE CODIGO IN (4, 9)`, [planoPix ? planoPix.CODIGO : 0, centro]);
  // Cartão parcelado pela loja
  const [loja] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_cartao')} WHERE CONTA = 4 AND CARTAO = 5`);
  if (!loja) {
    await u.inserir('financeiro', 'ct_cartao', [{ CONTA: 4, CARTAO: 5, NOME: 'Visa crédito parcelado loja', JUROS: 2.99, TIPO_CAR: 'C', TIPO_FIN: 'L', TAXA_SERV: 0, INTER_PARCELAS: 30, VOUCHER: 'N', ATIVO: 'S', INTEGRAR_CONCILIADORA: 'N', QTDE_PARCELAS: 3, DESC_AVISTA: 0, PARCELA_INICIAL: 1, PARCELA_FINAL: 12 }]);
  }
  // Boleto: juros, multa e desconto em planos próprios
  await u.sql(`UPDATE ${T('financeiro', 'tip_rece')} SET PLANO_FINANCEIRO_JUROS_ID = ?, CENTRO_CUSTO_JUROS_ID = ?, PLANO_FINANCEIRO_MULTA_ID = ?, CENTRO_CUSTO_MULTA_ID = ?,
      PLANO_FINANCEIRO_DESCONTO_ID = ?, CENTRO_CUSTO_DESCONTO_ID = ? WHERE CODIGO = 2`,
  [juros ? juros.CODIGO : 0, centro, juros ? juros.CODIGO : 0, centro, desconto ? desconto.CODIGO : 0, centro]);
  // Rafael: baixa sem caixa (conta Sicredi), sem as permissões de ajuste; Juliana: baixa no caixa das entregas
  await permitir(RAFAEL, PERMISSOES_RAFAEL);
  await permitir(JULIANA, PERMISSOES_JULIANA);
  for (const conta of [5, 9]) {
    await u.sql(`INSERT INTO ${T('financeiro', 'conta_vendedor')} (VENDEDOR, CONTA, PADRAO) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE PADRAO = VALUES(PADRAO)`, [RAFAEL, conta, conta === 5 ? 'S' : 'N']);
  }
  await u.sql(`INSERT INTO ${T('financeiro', 'conta_vendedor')} (VENDEDOR, CONTA, PADRAO) VALUES (?, 9, 'N') ON DUPLICATE KEY UPDATE PADRAO = PADRAO`, [DEMONSTRACAO]);
  const [filial] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'usuario_filial')} WHERE LIG_ID_USUARIO = ? AND LIG_ID_FILIAL = 1`, [RAFAEL]);
  if (!filial.qtd) await u.sql(`INSERT INTO ${T('principal', 'usuario_filial')} (LIG_ID_USUARIO, LIG_ID_FILIAL, PRIORIDADE) VALUES (?, 1, 1)`, [RAFAEL]);
}

async function gerar(ctx) {
  await preparar();
  const [feito] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'mv_caixa')} WHERE HISTORICO LIKE ?`, [`%${MARCA}%`]);
  const [feitoConta] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'cheques')} WHERE HISTORICO LIKE ?`, ['%demo espécies%']);
  if (feito.qtd || feitoConta.qtd) { ctx.contagem.baixa_especies = await agrupamentos(); return; }

  // Títulos em aberto de clientes com crédito e de outros clientes (os mesmos a cada base: ordem por código)
  const abertos = await u.sql(`SELECT CODIGO, CLIENTE, VALOR FROM ${T('financeiro', 'ct_receb')}
      WHERE IFNULL(VALOR_PAGO, 0) = 0 AND DATA_PGTO <= '1900-01-01' AND IFNULL(AGRUP_DESTINO, 0) = 0 AND IFNULL(AGRUP_ORIGEM, 0) = 0 AND FILIAL = 1
        AND VALOR BETWEEN 100 AND 3500 AND CODIGO NOT IN (SELECT CT_RECEB FROM ${T('financeiro', 'contas_cartoes')})
        AND CODIGO NOT IN (SELECT COD_REC FROM ${T('principal', 'comis_pgto')})
      ORDER BY CODIGO DESC LIMIT 40`);
  const usados = new Set();
  const pegar = (filtro = () => true) => { const t = abertos.find((x) => !usados.has(x.CODIGO) && filtro(x)); if (t) usados.add(t.CODIGO); return t; };
  const total = async (usuario, codigos) => {
    const r = await apiComo(usuario, 'GET', `/baixa_titulos/preparar?codigos=${codigos.join(',')}`);
    return { r, total: Math.round(r.titulos.reduce((s, x) => s + x.devido, 0) * 100) / 100 };
  };
  const hoje = u.dia(0);
  let qtd = 0;

  // 1. Caixa da loja (Demonstração, aberto hoje): dinheiro + cheque + cartão, com troco em dinheiro
  const t1 = pegar();
  if (t1) {
    const { total: v } = await total(DEMONSTRACAO, [t1.CODIGO]);
    const chequeV = Math.round(v * 0.4 * 100) / 100;
    const cartaoV = Math.round(v * 0.3 * 100) / 100;
    const dinheiro = Math.round((v - chequeV - cartaoV + 20) * 100) / 100;
    await apiComo(DEMONSTRACAO, 'POST', '/baixa_titulos', {
      tipo: 'R', data: hoje, titulos: [{ codigo: t1.CODIGO }], historico: `Recebido no balcão ${MARCA}`, troco: 20,
      formas: {
        dinheiro,
        cheques: [{ banco: '001', agencia: '1234', conta: '56789-0', numero: '000101', valor: chequeV, juros: 0, vencimento: u.dia(15), emitente: 'Cliente fictício do demo' }],
        cartoes: [{ cartao: (await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_cartao')} WHERE CONTA = 4 AND CARTAO = 5`))[0].CODIGO, valor: cartaoV, parcelas: 3, doc: '481516', autorizacao: 'A2342' }],
      },
    }, { tolerar: true }) && qtd++;
  }
  // 2. Caixa da loja: crédito do próprio cliente (cliente com crédito) + Pix na conta do Banco do Brasil
  const comCredito = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE CREDITO >= 300 ORDER BY CODIGO`)).map((c) => c.CODIGO);
  const t2 = pegar((x) => comCredito.includes(x.CLIENTE));
  if (t2) {
    const { total: v, r } = await total(DEMONSTRACAO, [t2.CODIGO]);
    const credito = Math.min(200, (r.credito && r.credito.disponivel) || 0);
    await apiComo(DEMONSTRACAO, 'POST', '/baixa_titulos', {
      tipo: 'R', data: hoje, titulos: [{ codigo: t2.CODIGO }], historico: MARCA,
      formas: { credito: { cliente: t2.CLIENTE, valor: credito }, pix: { valor: Math.round((v - credito) * 100) / 100, conta: 4 } },
    }, { tolerar: true }) && qtd++;
  }
  // 3. Caixa da loja: recebido a mais em dinheiro vira crédito do cliente
  const t3 = pegar();
  if (t3) {
    const { total: v } = await total(DEMONSTRACAO, [t3.CODIGO]);
    await apiComo(DEMONSTRACAO, 'POST', '/baixa_titulos', { tipo: 'R', data: hoje, titulos: [{ codigo: t3.CODIGO }], historico: MARCA, formas: { dinheiro: Math.ceil(v / 50) * 50 + 50 } }, { tolerar: true }) && qtd++;
  }
  // 4. Sem caixa (Rafael, conta Sicredi): cheque em carteira; e uma baixa parcial em dinheiro
  const t4 = pegar();
  if (t4) {
    const { total: v } = await total(RAFAEL, [t4.CODIGO]);
    await apiComo(RAFAEL, 'POST', '/baixa_titulos', {
      tipo: 'R', data: hoje, conta: 5, titulos: [{ codigo: t4.CODIGO }], historico: 'Cheque recebido pelo financeiro',
      formas: { cheques: [{ banco: '237', agencia: '0456', conta: '11223-4', numero: '000777', valor: v, vencimento: u.dia(30), emitente: 'Emitente fictício do demo espécies' }] },
    }, { tolerar: true }) && qtd++;
  }
  const t5 = pegar();
  if (t5) {
    const { total: v } = await total(RAFAEL, [t5.CODIGO]);
    await apiComo(RAFAEL, 'POST', '/baixa_titulos', { tipo: 'R', data: hoje, conta: 5, parcial: true, titulos: [{ codigo: t5.CODIGO }], historico: 'Pagamento parcial', formas: { dinheiro: Math.round(v * 0.5 * 100) / 100 } }, { tolerar: true }) && qtd++;
  }
  // 5. Caixa das entregas (Juliana): dinheiro com troco, depois estornada (fica no histórico)
  const t6 = pegar();
  if (t6) {
    const { total: v } = await total(JULIANA, [t6.CODIGO]);
    const r = await apiComo(JULIANA, 'POST', '/baixa_titulos', { tipo: 'R', data: hoje, titulos: [{ codigo: t6.CODIGO }], historico: MARCA, troco: 10, formas: { dinheiro: Math.round((v + 10) * 100) / 100 } }, { tolerar: true });
    if (r) { qtd++; await apiComo(JULIANA, 'POST', '/baixa_titulos/estorno', { tipo: 'R', codigo: t6.CODIGO }, { tolerar: true }); }
  }
  qtd += await agrupamentos();
  ctx.contagem.baixa_especies = qtd;
}

/**
 * Agrupamento (3 títulos em 1, documento AG-DEMO) e desmembramento (1 título em 3, documentos DM-DEMO-1..3) feitos por
 * SQL como o desktop grava (AGRUP_DESTINO nos originais, AGRUP_ORIGEM no gerado). Pela API: baixa o agrupado no caixa da
 * loja (os 3 originais baixam junto) e a primeira parcela do desmembrado na conta (o original ganha um título com o
 * restante); a segunda parcela fica em aberto para os prints da janela de baixa.
 */
async function agrupamentos() {
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE 'AG-DEMO%' OR DOCUMENTO LIKE 'DM-DEMO%'`);
  if (ja.qtd) return 0;
  const livre = `IFNULL(VALOR_PAGO, 0) = 0 AND DATA_PGTO <= '1900-01-01' AND IFNULL(AGRUP_DESTINO, 0) = 0 AND IFNULL(AGRUP_ORIGEM, 0) = 0 AND FILIAL = 1
      AND CODIGO NOT IN (SELECT CT_RECEB FROM ${T('financeiro', 'contas_cartoes')}) AND CODIGO NOT IN (SELECT COD_REC FROM ${T('principal', 'comis_pgto')})`;
  const [dono] = await u.sql(`SELECT CLIENTE c FROM ${T('financeiro', 'ct_receb')} WHERE ${livre} AND VALOR BETWEEN 100 AND 2000 GROUP BY CLIENTE HAVING COUNT(*) >= 4 ORDER BY CLIENTE LIMIT 1`);
  if (!dono) return 0;
  const titulos = await u.sql(`SELECT * FROM ${T('financeiro', 'ct_receb')} WHERE ${livre} AND VALOR BETWEEN 100 AND 2000 AND CLIENTE = ? ORDER BY CODIGO LIMIT 4`, [dono.c]);
  const [g] = await u.sql(`SELECT IFNULL(MAX(AGRUP_DESTINO), 0) + 1 g FROM ${T('financeiro', 'ct_receb')}`);
  const competencia = `${u.dia(15).slice(5, 7)}/${u.dia(15).slice(0, 4)}`;
  const gerar = async (base, documento, valor, vencimento, grupo) => (await u.sql(`INSERT INTO ${T('financeiro', 'ct_receb')} (FILIAL, DOCUMENTO, CLIENTE, VALOR, VENCIMENTO, HISTORICO,
      CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO, TIPO_RECEBIMENTO, COMPETENCIA, VENDEDOR, DATA_LANCAMENTO, CHAVE_MVTO, PARCELA, AGRUP_ORIGEM, AGRUP_DESTINO)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?, 0, 1, ?, 0)`,
  [base.FILIAL, documento, base.CLIENTE, valor, vencimento, 'Título gerado por agrupamento/desmembramento (demo)', base.CENTRO_CUSTO, base.DEPART, base.TIPO_RECEBIMENTO, competencia, base.VENDEDOR, u.dia(-2), grupo])).insertId;
  // Agrupamento: 3 títulos em 1
  const tres = titulos.slice(0, 3);
  const grupoA = g.g;
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET AGRUP_DESTINO = ? WHERE CODIGO IN (?)`, [grupoA, tres.map((x) => x.CODIGO)]);
  const totalA = Math.round(tres.reduce((s, x) => s + Number(x.VALOR), 0) * 100) / 100;
  const agrupado = await gerar(tres[0], 'AG-DEMO', totalA, u.dia(0), grupoA);
  // Desmembramento: 1 título em 3 parcelas (a última leva a sobra dos centavos)
  const um = titulos[3];
  const grupoD = grupoA + 1;
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET AGRUP_DESTINO = ? WHERE CODIGO = ?`, [grupoD, um.CODIGO]);
  const parte = Math.round((Number(um.VALOR) / 3) * 100) / 100;
  const parcelas = [];
  for (let i = 1; i <= 3; i++) parcelas.push(await gerar(um, `DM-DEMO-${i}`, i < 3 ? parte : Math.round((Number(um.VALOR) - parte * 2) * 100) / 100, u.dia(30 * (i - 1)), grupoD));
  let qtd = 0;
  // Baixas pela API: agrupado no caixa da loja e a primeira parcela do desmembrado na conta (Rafael)
  const valorDe = async (usuario, codigo) => (await apiComo(usuario, 'GET', `/baixa_titulos/preparar?codigos=${codigo}`)).titulos[0].devido;
  if (await apiComo(DEMONSTRACAO, 'POST', '/baixa_titulos', { tipo: 'R', data: u.dia(0), titulos: [{ codigo: agrupado }], historico: MARCA, formas: { dinheiro: await valorDe(DEMONSTRACAO, agrupado) } }, { tolerar: true })) qtd++;
  if (await apiComo(RAFAEL, 'POST', '/baixa_titulos', { tipo: 'R', data: u.dia(0), conta: 5, titulos: [{ codigo: parcelas[0] }], historico: 'Primeira parcela do desmembramento', formas: { dinheiro: await valorDe(RAFAEL, parcelas[0]) } }, { tolerar: true })) qtd++;
  return qtd;
}

module.exports = { gerar, preparar };

if (require.main === module) {
  (async () => {
    const ctx = { avisos: [], contagem: {} };
    await u.prepararApi();
    await gerar(ctx);
    console.log('Baixas de exemplo gravadas:', ctx.contagem.baixa_especies, u.falhas.length ? `\nFalhas:\n  ${u.falhas.join('\n  ')}` : '');
    await u.fechar();
  })().catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
