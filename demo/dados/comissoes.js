// Vendas > Comissões > Gerenciador de comissões (prints da wiki e testes de tela): comissões fictícias em
// principal.comis_pgto sobre notas de venda do demo, nos dois formatos que convivem por linha — por faturamento
// (COD_REC = 0) e por parcela do contas a receber (COD_REC = título) —, liberadas (automática e manual), bloqueada,
// devolução (valor negativo), duas pagas pelo próprio gerenciador (POST /comissao_gerenciador/pagamento, com os títulos
// a pagar e o histórico reais) e as de uma indicação; a Patrícia Sena Moura (7) com o fornecedor e o plano da comissão no
// cadastro e só 072.01/.03/.04/.05 (sem a 072.02: só vê as dela) e o Sérgio Matos Freire (10, indicação) sem fornecedor
// nem plano (o "Gerar pagamento" responde 422; o Sérgio está bloqueado no demo e não entra no sistema) e o Rafael Tavares
// Lima (3) com 072.01 e 072.02, sem a 072.04 (vê as comissões de todos com os dados restritos ocultos). Tudo fictício.
// Reexecutável: apaga e recria o que gerou (comis_pgto com SINCRONIZADO = 8 e os títulos a pagar "COMIS-DEMO").
// Rodar sozinho: node demo/dados/comissoes.js
const u = require('./util');

const MARCA = 8; // comis_pgto.SINCRONIZADO das linhas desta etapa
const PATRICIA = 7;
const SERGIO = 10;
const RAFAEL = 3;

async function limpar() {
  const T = u.T;
  const titulos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO LIKE 'COMIS-DEMO%'`)).map((x) => x.c);
  if (titulos.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'contas_comis')} WHERE CONTA IN (?)`, [titulos]);
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO IN (?)`, [titulos]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'comis_pgto')} WHERE SINCRONIZADO = ?`, [MARCA]);
  await u.sql(`DELETE FROM ${T('principal', 'comis_ger')} WHERE SINCRONIZADO = ?`, [MARCA]);
  await u.sql(`DELETE FROM ${T('principal', 'comis_gerorca')} WHERE SINCRONIZADO = ?`, [MARCA]);
  await u.sql(`DELETE FROM ${T('principal', 'vend_nf')} WHERE SINCRONIZADO = ?`, [MARCA]);
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR IN (?, ?, ?) AND OPCOES LIKE '072.%'`, [PATRICIA, SERGIO, RAFAEL]);
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await limpar();

  // 1. Cadastro da comissão no colaborador: Patrícia com fornecedor e plano; Sérgio sem (indicação)
  const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Comiss%' ORDER BY CODIGO LIMIT 1`);
  const [forn] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1 OFFSET 3`);
  const [centro] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
  await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET COMISSIONADO = 'S', COMISSAO_FORNECEDOR_ID = ?, COMISSAO_PLANO_CONTAS_ID = ?, COMISSAO_CENTRO_CUSTO_ID = ?
    WHERE CODIGO = ?`, [forn ? forn.c : 0, plano ? plano.c : 0, centro ? centro.c : 0, PATRICIA]);
  await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET COMISSIONADO = 'S', COMISSAO_FORNECEDOR_ID = 0, COMISSAO_PLANO_CONTAS_ID = 0, COMISSAO_CENTRO_CUSTO_ID = 0
    WHERE CODIGO = ?`, [SERGIO]);

  // 2. Notas de venda da empresa 1 (as mais recentes) e, para a parcela, as que têm títulos a receber
  const vendas = await u.sql(`SELECT N.CODIGO nota, N.TOTAL_NF total FROM ${T('principal', 'cad_nf')} N
    JOIN ${T('principal', 'transacoes')} TR ON TR.CODIGO = N.TRANSACAO AND TR.FILIAL = N.FILIAL
    WHERE N.FILIAL = 1 AND TR.TIPO = 'V' AND TR.ENT_SAI = 'S' AND IFNULL(N.CANCELADA, 'N') <> 'S' AND N.TOTAL_NF > 100
      AND N.CODIGO NOT IN (SELECT COD_NF FROM ${T('principal', 'comis_pgto')})
    ORDER BY N.DATA_EMISSAO DESC, N.CODIGO DESC LIMIT 6`);
  const parcelas = await u.sql(`SELECT R.CODIGO titulo, R.CHAVE_MVTO nota, R.VALOR valor, R.VENCIMENTO vencimento, R.PARCELA parcela
    FROM ${T('financeiro', 'ct_receb')} R WHERE R.FILIAL = 1 AND R.CHAVE_MVTO > 0 AND IFNULL(R.AGRUP_ORIGEM, 0) = 0
      AND R.CODIGO NOT IN (SELECT COD_REC FROM ${T('principal', 'comis_pgto')})
      AND R.CHAVE_MVTO NOT IN (?) ORDER BY R.VENCIMENTO DESC, R.CODIGO LIMIT 5`, [vendas.length ? vendas.map((v) => v.nota) : [0]]);
  const [devolucao] = await u.sql(`SELECT N.CODIGO nota, N.TOTAL_NF total FROM ${T('principal', 'cad_nf')} N
    JOIN ${T('principal', 'transacoes')} TR ON TR.CODIGO = N.TRANSACAO AND TR.FILIAL = N.FILIAL
    WHERE N.FILIAL = 1 AND TR.TIPO = 'D' AND TR.ENT_SAI = 'E' ORDER BY N.CODIGO DESC LIMIT 1`);
  if (vendas.length < 6 || parcelas.length < 3) {
    ctx.avisos.push(`Comissões: poucas notas/parcelas no demo (${vendas.length} notas, ${parcelas.length} parcelas); geradas só as possíveis.`);
  }

  // Datas no mês corrente (quem não tem dados restritos só vê o vencimento do mês)
  const hoje = u.dia(0);
  const mes = (d) => `${hoje.slice(0, 8)}${String(Math.min(d, 28)).padStart(2, '0')}`;
  const r2 = (v) => Math.round(v * 100) / 100;
  const linha = (c) => ({
    COD_REC: 0, comis_paga: 0, DATA_PGTO: '0000-00-00', DATA_LIB: '0000-00-00', TIPO_LIB: 'A', LIBERADO: 'N', SINCRONIZADO: MARCA,
    DATA_CADASTRO: mes(2), VENCIMENTO: mes(25), ...c,
  });
  const linhas = [];
  // Patrícia, por faturamento: duas liberadas automáticas (serão pagas abaixo), uma liberada à mão e uma bloqueada
  vendas.slice(0, 4).forEach((v, i) => {
    const base = Number(v.total);
    const liberada = i !== 3;
    linhas.push(linha({
      COD_NF: v.nota, VEND: PATRICIA, BASE: base, COMISSAO: r2(base * 0.05), LIBERADO: liberada ? 'S' : 'N',
      TIPO_LIB: i === 2 ? 'M' : 'A', DATA_LIB: liberada ? mes(5 + i) : '0000-00-00', DATA_CADASTRO: mes(2 + i),
    }));
  });
  // Patrícia, devolução (valor negativo, liberada)
  if (devolucao) {
    const base = -Math.min(Number(devolucao.total) || 200, 600);
    linhas.push(linha({ COD_NF: devolucao.nota, VEND: PATRICIA, BASE: base, COMISSAO: r2(base * 0.05), LIBERADO: 'S', DATA_LIB: mes(9), DATA_CADASTRO: mes(9) }));
  }
  // Patrícia, por parcela: a primeira liberada (recebida), a segunda bloqueada (a receber)
  parcelas.slice(0, 2).forEach((p, i) => {
    const base = Number(p.valor);
    linhas.push(linha({
      COD_NF: p.nota, VEND: PATRICIA, COD_REC: p.titulo, BASE: base, COMISSAO: r2(base * 0.03), LIBERADO: i === 0 ? 'S' : 'N',
      DATA_LIB: i === 0 ? mes(12) : '0000-00-00', DATA_CADASTRO: mes(3), VENCIMENTO: mes(20 + i),
    }));
  });
  // Sérgio (indicação), por parcela e por faturamento: liberadas e uma bloqueada
  parcelas.slice(2, 5).forEach((p, i) => {
    const base = Number(p.valor);
    linhas.push(linha({
      COD_NF: p.nota, VEND: SERGIO, COD_REC: p.titulo, BASE: base, COMISSAO: r2(base * 0.02), LIBERADO: i < 2 ? 'S' : 'N',
      DATA_LIB: i < 2 ? mes(14) : '0000-00-00', DATA_CADASTRO: mes(4), VENCIMENTO: mes(22),
    }));
  });
  vendas.slice(4, 6).forEach((v) => {
    const base = Number(v.total);
    linhas.push(linha({ COD_NF: v.nota, VEND: SERGIO, BASE: base, COMISSAO: r2(base * 0.02), LIBERADO: 'S', DATA_LIB: mes(15), DATA_CADASTRO: mes(6) }));
  });
  if (linhas.length) await u.inserir('principal', 'comis_pgto', linhas);
  const itens = await gerarItens(ctx, { vendas, mes, r2 });

  // 3. Permissões: Patrícia sem a 072.02 (só as dela); Rafael vê todos, sem os dados restritos (072.04)
  await u.inserir('principal', 'permissoes', [
    ...['072.01', '072.03', '072.04', '072.05', '072.07'].map((o) => ({ VENDEDOR: PATRICIA, OPCOES: o })),
    ...['072.01', '072.02'].map((o) => ({ VENDEDOR: RAFAEL, OPCOES: o })),
  ]);

  // 4. Liberação manual e pagamento pela API (histórico e títulos reais): as duas primeiras da Patrícia são pagas
  const ids = (await u.sql(`SELECT CODIGO c, COD_NF nota FROM ${T('principal', 'comis_pgto')} WHERE SINCRONIZADO = ? AND VEND = ? ORDER BY CODIGO`, [MARCA, PATRICIA]));
  const daNota = (nota) => (ids.find((x) => Number(x.nota) === Number(nota)) || {}).c;
  const pagar = vendas.slice(0, 2).map((v) => daNota(v.nota)).filter(Boolean);
  if (vendas[2] && daNota(vendas[2].nota)) {
    // a "liberada à mão" passa pela API (bloqueia e libera de novo: o histórico mostra as duas)
    await u.api('POST', '/comissao_gerenciador/bloquear', { ids: [daNota(vendas[2].nota)] }, { tolerar: true });
    await u.api('POST', '/comissao_gerenciador/liberar', { ids: [daNota(vendas[2].nota)] }, { tolerar: true });
  }
  let titulos = 0;
  if (pagar.length && plano && forn) {
    const r = await u.api('POST', '/comissao_gerenciador/pagamento', {
      ids: pagar, filial: 1, competencia: `${hoje.slice(5, 7)}/${hoje.slice(0, 4)}`, documento: 'COMIS-DEMO', quantidade: 2, dias_primeira: 10, intervalo: 30,
      historico: 'Comissoes de vendas - demonstracao',
    }, { tolerar: true });
    titulos = r && r.titulos ? r.titulos.length : 0;
  }
  ctx.contagem.comissoes = `${linhas.length} comissões, ${pagar.length} pagas em ${titulos} título(s), ${itens}`;
  return ctx.contagem.comissoes;
}

/*
 * Comissões por item (Gerenciador > Comissões por item): os itens (comis_ger) de cada comissão gerada acima, a partir dos
 * produtos e serviços da nota (CHAVE = código do produto, ITEM = sequência na nota; por parcela, CONTA_RECEBER_ID = título),
 * com a base e a comissão divididas pelo total de cada item; um segundo vendedor (2) numa nota da Patrícia, para o limite
 * do LIMIT_COMIS; os totais em vend_nf; e um pedido faturado em duas notas com a comissão do Sérgio calculada sobre o
 * pedido (comis_gerorca + cópia em comis_ger de cada nota + comissão a pagar de cada nota), para a propagação. O cliente
 * da primeira nota fica como atacado (filtro do relatório). Tudo marcado com SINCRONIZADO = 8.
 */
async function gerarItens(ctx, { vendas, mes, r2 }) {
  const T = u.T;
  const comissoes = await u.sql(`SELECT CODIGO codigo, COD_NF nota, VEND vend, COD_REC titulo, BASE base, COMISSAO comissao
    FROM ${T('principal', 'comis_pgto')} WHERE SINCRONIZADO = ? ORDER BY CODIGO`, [MARCA]);
  const itensDaNota = async (nota) => [
    ...(await u.sql(`SELECT ITEM item, PRODUTO chave, 'P' tipo, GREATEST(VALOR_UNITARIO * QUANTIDADE - IFNULL(VALOR_DESCONTO, 0), 0.01) total
      FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO = ? AND TIPO = 'F' ORDER BY ITEM`, [nota])),
    ...(await u.sql(`SELECT ITEM item, SERVICO chave, 'S' tipo, GREATEST(VALOR_UNITARIO * QUANTIDADE - IFNULL(VALOR_DESCONTO, 0), 0.01) total
      FROM ${T('principal', 'mvto_servicos')} WHERE CHAVE_MVTO = ? ORDER BY ITEM`, [nota])),
  ];
  // Divide `valor` pelos itens na proporção do total de cada um (o resto vai no último)
  const dividir = (valor, lista) => {
    const soma = lista.reduce((s, i) => s + Number(i.total), 0) || 1;
    const partes = lista.map((i) => r2(valor * Number(i.total) / soma));
    if (partes.length) partes[partes.length - 1] = r2(valor - partes.slice(0, -1).reduce((s, x) => s + x, 0));
    return partes;
  };
  const ger = [];
  const vendNf = [];
  let semItens = 0;
  for (const c of comissoes) {
    const lista = await itensDaNota(c.nota);
    if (!lista.length) { semItens++; continue; }
    const bases = dividir(Math.abs(Number(c.base)), lista);
    const valores = dividir(Math.abs(Number(c.comissao)), lista);
    lista.forEach((i, n) => ger.push({
      COD_PED: 0, COD_NF: c.nota, VEND: c.vend, ITEM: i.item, TIPO: i.tipo, CHAVE: i.chave, BASE: bases[n], COMISSAO: valores[n],
      CONTA_RECEBER_ID: Number(c.titulo) > 0 ? c.titulo : null, SINCRONIZADO: MARCA,
    }));
    vendNf.push({ COD_NF: c.nota, VENDEDOR: c.vend });
  }
  // Segundo vendedor (2) na nota bloqueada da Patrícia: 4% dos mesmos itens (o limite fica base − essa comissão)
  const outra = vendas[3] && comissoes.find((c) => Number(c.nota) === Number(vendas[3].nota) && Number(c.vend) === PATRICIA);
  if (outra) {
    const lista = await itensDaNota(outra.nota);
    const bases = dividir(Math.abs(Number(outra.base)), lista);
    lista.forEach((i, n) => ger.push({
      COD_PED: 0, COD_NF: outra.nota, VEND: 2, ITEM: i.item, TIPO: i.tipo, CHAVE: i.chave, BASE: bases[n], COMISSAO: r2(bases[n] * 0.04), CONTA_RECEBER_ID: null, SINCRONIZADO: MARCA,
    }));
    if (lista.length) vendNf.push({ COD_NF: outra.nota, VENDEDOR: 2 });
  }

  // Pedido faturado em duas notas (empresa 1) com a comissão do Sérgio sobre o pedido
  let pedidoTexto = 'sem pedido em duas notas no demo';
  const [ped] = await u.sql(`SELECT PN.PEDIDO pedido, GROUP_CONCAT(DISTINCT PN.NF ORDER BY PN.NF) notas FROM ${T('principal', 'pedidos_nf')} PN
    JOIN ${T('principal', 'cad_nf')} N ON N.CODIGO = PN.NF AND N.FILIAL = 1
    WHERE PN.COMP_VEND = 'V' GROUP BY PN.PEDIDO HAVING COUNT(DISTINCT PN.NF) > 1 ORDER BY PN.PEDIDO DESC LIMIT 1`);
  if (ped) {
    const notas = String(ped.notas).split(',').map(Number);
    await u.sql(`DELETE FROM ${T('principal', 'comis_pgto')} WHERE SINCRONIZADO = ? AND VEND = ? AND COD_NF IN (?)`, [MARCA, SERGIO, notas]);
    for (let i = ger.length - 1; i >= 0; i--) if (ger[i].VEND === SERGIO && notas.includes(Number(ger[i].COD_NF))) ger.splice(i, 1);
    const doPedido = await u.sql(`SELECT SEQUENCIA item, PRODUTO chave, GREATEST(UNITARIO * QUANTIDADE - IFNULL(DESCONTO, 0), 0.01) total
      FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ? ORDER BY SEQUENCIA`, [ped.pedido]);
    await u.sql(`DELETE FROM ${T('principal', 'comis_gerorca')} WHERE COD_PED = ? AND VEND = ?`, [ped.pedido, SERGIO]);
    const orca = doPedido.map((i) => ({ COD_PED: ped.pedido, VEND: SERGIO, ITEM: i.item, TIPO: 'P', CHAVE: i.chave, BASE: r2(Number(i.total)), COMISSAO: r2(Number(i.total) * 0.03), SINCRONIZADO: MARCA }));
    if (orca.length) await u.inserir('principal', 'comis_gerorca', orca);
    const pgto = [];
    for (const nota of notas) {
      const produtos = (await u.sql(`SELECT DISTINCT PRODUTO p FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO = ? AND TIPO = 'F'`, [nota])).map((x) => Number(x.p));
      // Os itens do pedido que a nota faturou (pelo produto); no demo, se nenhum casar, a nota leva todos os itens do pedido
      const casados = orca.filter((o) => produtos.includes(Number(o.CHAVE)));
      const copias = casados.length ? casados : orca;
      if (!copias.length) continue;
      copias.forEach((o) => ger.push({ COD_PED: ped.pedido, COD_NF: nota, VEND: SERGIO, ITEM: o.ITEM, TIPO: 'P', CHAVE: o.CHAVE, BASE: o.BASE, COMISSAO: o.COMISSAO, CONTA_RECEBER_ID: null, SINCRONIZADO: MARCA }));
      pgto.push({
        COD_NF: nota, VEND: SERGIO, COD_REC: 0, BASE: r2(copias.reduce((s, o) => s + o.BASE, 0)), COMISSAO: r2(copias.reduce((s, o) => s + o.COMISSAO, 0)),
        comis_paga: 0, DATA_PGTO: '0000-00-00', LIBERADO: 'S', DATA_LIB: mes(16), TIPO_LIB: 'A', DATA_CADASTRO: mes(7), VENCIMENTO: mes(26), SINCRONIZADO: MARCA,
      });
      vendNf.push({ COD_NF: nota, VENDEDOR: SERGIO });
    }
    if (pgto.length) await u.inserir('principal', 'comis_pgto', pgto);
    // Totais do vendedor no pedido (vend_orca), como o gerador sobre pedido do desktop
    await u.sql(`DELETE FROM ${T('principal', 'vend_orca')} WHERE ORCAMENTO = ? AND VENDEDOR = ? AND SINCRONIZADO = ?`, [ped.pedido, SERGIO, MARCA]);
    await u.sql(`INSERT IGNORE INTO ${T('principal', 'vend_orca')} (ORCAMENTO, VENDEDOR, SEQ, BASE_PROD, COMIS_PROD, COMISSIONADO, SINCRONIZADO)
      SELECT ?, ?, IFNULL((SELECT MAX(SEQ) FROM ${T('principal', 'vend_orca')} X WHERE X.ORCAMENTO = ?), 0) + 1, ?, ?, 'S', ? FROM DUAL`,
    [ped.pedido, SERGIO, ped.pedido, r2(orca.reduce((s, o) => s + o.BASE, 0)), r2(orca.reduce((s, o) => s + o.COMISSAO, 0)), MARCA]).catch(() => {});
    pedidoTexto = `pedido ${ped.pedido} em ${pgto.length} nota(s) com comissão sobre o pedido`;
  }
  if (ger.length) await u.inserir('principal', 'comis_ger', ger);

  // Totais do vendedor na nota (vend_nf), como o gerador do desktop: cria a linha que faltar e soma os itens
  for (const v of vendNf) {
    await u.sql(`INSERT IGNORE INTO ${T('principal', 'vend_nf')} (COD_NF, VENDEDOR, SEQ, COMISSIONADO, SINCRONIZADO)
      SELECT ?, ?, IFNULL((SELECT MAX(SEQ) FROM ${T('principal', 'vend_nf')} X WHERE X.COD_NF = ?), 0) + 1, 'S', ? FROM DUAL`, [v.COD_NF, v.VENDEDOR, v.COD_NF, MARCA]).catch(() => {});
    await u.sql(`UPDATE ${T('principal', 'vend_nf')} D SET
        D.BASE_PROD = (SELECT ROUND(IFNULL(SUM(IF(COMISSAO > 0, BASE, 0)), 0), 2) FROM ${T('principal', 'comis_ger')} WHERE COD_NF = D.COD_NF AND VEND = D.VENDEDOR AND TIPO = 'P'),
        D.COMIS_PROD = (SELECT ROUND(IFNULL(SUM(COMISSAO), 0), 2) FROM ${T('principal', 'comis_ger')} WHERE COD_NF = D.COD_NF AND VEND = D.VENDEDOR AND TIPO = 'P'),
        D.BASE_SERV = (SELECT ROUND(IFNULL(SUM(IF(COMISSAO > 0, BASE, 0)), 0), 2) FROM ${T('principal', 'comis_ger')} WHERE COD_NF = D.COD_NF AND VEND = D.VENDEDOR AND TIPO = 'S'),
        D.COMIS_SERV = (SELECT ROUND(IFNULL(SUM(COMISSAO), 0), 2) FROM ${T('principal', 'comis_ger')} WHERE COD_NF = D.COD_NF AND VEND = D.VENDEDOR AND TIPO = 'S')
      WHERE D.COD_NF = ? AND D.VENDEDOR = ?`, [v.COD_NF, v.VENDEDOR]);
  }

  // Cliente da primeira nota como atacado (opção Atacado/Varejo do relatório)
  if (vendas[0]) await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET ATAC_VAREJO = 'A' WHERE CODIGO = (SELECT CODIGO_CLI_FOR FROM ${T('principal', 'cad_nf')} WHERE CODIGO = ?)`, [vendas[0].nota]);
  if (semItens) ctx.avisos.push(`Comissões: ${semItens} comissão(ões) sem produtos/serviços na nota ficaram sem itens (aparecem só para consulta).`);
  return `${ger.length} itens de comissão, ${pedidoTexto}`;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log(`Comissões: ${await gerar(ctx)}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
