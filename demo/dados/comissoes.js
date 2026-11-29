// Vendas > Comissões > Gerenciador de comissões (prints da wiki e testes de tela): comissões fictícias em
// principal.comis_pgto sobre notas de venda do demo, nos dois formatos que convivem por linha — por faturamento
// (COD_REC = 0) e por parcela do contas a receber (COD_REC = título) —, liberadas (automática e manual), bloqueada,
// devolução (valor negativo), duas pagas pelo próprio gerenciador (POST /comissao_gerenciador/pagamento, com os títulos
// a pagar e o histórico reais) e as de uma indicação; a Patrícia Sena Moura (7) com o fornecedor e o plano da comissão no
// cadastro e só 072.01/.03/.04/.05 (sem a 072.02: só vê as dela) e o Sérgio Matos Freire (10, indicação) sem fornecedor
// nem plano (o "Gerar pagamento" responde 422; o Sérgio está bloqueado no demo e não entra no sistema) e o Rafael Tavares
// Lima (3) com 072.01 e 072.02, sem a 072.04 (vê as comissões de todos com os dados restritos ocultos) e a Juliana Prado
// Nogueira (4) com 072.01, 072.02, 072.04 e 072.08, sem a 072.03 (vê os itens; "Gravar itens" mostra o Acesso Negado)
// e sem a 102.01 (a opção "Contas a receber do vendedor" da planilha avisa). Tudo fictício.
// Também: uma nota em três parcelas da Patrícia com os itens só da nota inteira e a primeira parcela paga (a alteração
// dos itens vai para as outras duas) e títulos a receber de uma cliente com o CPF da Patrícia ("Contas a receber do
// vendedor" do relatório).
// Reexecutável: apaga e recria o que gerou (comis_pgto com SINCRONIZADO = 8, os títulos a pagar "COMIS-DEMO" e os
// títulos a receber "COMIS-PARC-DEMO"/"CRV-DEMO").
// Rodar sozinho: node demo/dados/comissoes.js
const u = require('./util');

const MARCA = 8; // comis_pgto.SINCRONIZADO das linhas desta etapa
const PATRICIA = 7;
const SERGIO = 10;
const RAFAEL = 3;
const JULIANA = 4; // vê os dados restritos de todos (072.01/.02/.04), sem alterar (072.03): "Gravar itens" mostra o Acesso Negado

async function limpar() {
  const T = u.T;
  const titulos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO LIKE 'COMIS-DEMO%'`)).map((x) => x.c);
  if (titulos.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'contas_comis')} WHERE CONTA IN (?)`, [titulos]);
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO IN (?)`, [titulos]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'comis_pgto')} WHERE SINCRONIZADO = ?`, [MARCA]);
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE 'COMIS-PARC-DEMO%' OR DOCUMENTO LIKE 'CRV-DEMO%'`);
  await u.sql(`DELETE FROM ${T('principal', 'comis_ger')} WHERE SINCRONIZADO = ?`, [MARCA]);
  await u.sql(`DELETE FROM ${T('principal', 'comis_gerorca')} WHERE SINCRONIZADO = ?`, [MARCA]);
  await u.sql(`DELETE FROM ${T('principal', 'vend_nf')} WHERE SINCRONIZADO = ?`, [MARCA]);
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR IN (?, ?, ?, ?) AND OPCOES LIKE '072.%'`, [PATRICIA, SERGIO, RAFAEL, JULIANA]);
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

  // 2. Notas de venda da empresa 1 (as mais recentes com produtos, para as comissões terem itens) e, para a parcela, as
  //    que têm títulos a receber
  const vendas = await u.sql(`SELECT N.CODIGO nota, N.TOTAL_NF total FROM ${T('principal', 'cad_nf')} N
    JOIN ${T('principal', 'transacoes')} TR ON TR.CODIGO = N.TRANSACAO AND TR.FILIAL = N.FILIAL
    WHERE N.FILIAL = 1 AND TR.TIPO = 'V' AND TR.ENT_SAI = 'S' AND IFNULL(N.CANCELADA, 'N') <> 'S' AND N.TOTAL_NF > 100
      AND N.CODIGO NOT IN (SELECT COD_NF FROM ${T('principal', 'comis_pgto')})
    ORDER BY EXISTS (SELECT 1 FROM ${T('principal', 'mvto_produtos')} M WHERE M.CHAVE_MVTO = N.CODIGO AND M.TIPO = 'F') DESC, N.DATA_EMISSAO DESC, N.CODIGO DESC LIMIT 6`);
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
  const parcelada = await gerarParceladaSoNota(ctx, { vendas, mes, r2 });
  const receber = await gerarContasReceberVendedor();

  // 3. Permissões: Patrícia sem a 072.02 (só as dela); Rafael vê todos, sem os dados restritos (072.04)
  await u.inserir('principal', 'permissoes', [
    ...['072.01', '072.03', '072.04', '072.05', '072.07'].map((o) => ({ VENDEDOR: PATRICIA, OPCOES: o })),
    ...['072.01', '072.02'].map((o) => ({ VENDEDOR: RAFAEL, OPCOES: o })),
    ...['072.01', '072.02', '072.04', '072.08'].map((o) => ({ VENDEDOR: JULIANA, OPCOES: o })),
  ]);

  // 4. Liberação manual e pagamento pela API (histórico e títulos reais): as duas primeiras da Patrícia são pagas
  const ids = (await u.sql(`SELECT CODIGO c, COD_NF nota FROM ${T('principal', 'comis_pgto')} WHERE SINCRONIZADO = ? AND VEND = ? ORDER BY CODIGO`, [MARCA, PATRICIA]));
  const daNota = (nota) => (ids.find((x) => Number(x.nota) === Number(nota)) || {}).c;
  const pagar = [...vendas.slice(0, 2).map((v) => daNota(v.nota)).filter(Boolean), ...(parcelada.pagar ? [parcelada.pagar] : [])];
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
  const regras = await gerarRegras();
  ctx.contagem.comissoes = `${linhas.length} comissões, ${pagar.length} pagas em ${titulos} título(s), ${itens}, ${parcelada.texto}, ${receber}, ${regras}`;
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

/** Tipo de recebimento, plano e centro mais usados nos títulos a receber do demo (o tipo tem chave estrangeira). */
async function padraoReceber() {
  const [p] = await u.sql(`SELECT TIPO_RECEBIMENTO t, CENTRO_CUSTO c, DEPART d FROM ${u.T('financeiro', 'ct_receb')} WHERE IFNULL(TIPO_RECEBIMENTO, 0) > 0
    GROUP BY TIPO_RECEBIMENTO, CENTRO_CUSTO, DEPART ORDER BY COUNT(*) DESC LIMIT 1`);
  return p ? { TIPO_RECEBIMENTO: p.t, CENTRO_CUSTO: p.c, DEPART: p.d } : {};
}

/*
 * Comissão por parcela com os itens só da nota inteira (comis_ger sem CONTA_RECEBER_ID): uma nota de venda sem títulos a
 * receber ganha três parcelas ("COMIS-PARC-DEMO-n") e a Patrícia uma comissão em cada uma (4%); a primeira fica liberada
 * para ser paga junto com as outras (devolve o código dela em `pagar`). Ao alterar os itens, a paga fica como está e o
 * novo total vai para as outras duas, na proporção da base.
 */
async function gerarParceladaSoNota(ctx, { vendas, mes, r2 }) {
  const T = u.T;
  const [nf] = await u.sql(`SELECT N.CODIGO nota, N.CODIGO_CLI_FOR cliente, N.DATA_EMISSAO emissao FROM ${T('principal', 'cad_nf')} N
    JOIN ${T('principal', 'transacoes')} TR ON TR.CODIGO = N.TRANSACAO AND TR.FILIAL = N.FILIAL
    WHERE N.FILIAL = 1 AND TR.TIPO = 'V' AND TR.ENT_SAI = 'S' AND IFNULL(N.CANCELADA, 'N') <> 'S' AND N.TOTAL_NF BETWEEN 1500 AND 6000
      AND NOT EXISTS (SELECT 1 FROM ${T('financeiro', 'ct_receb')} R WHERE R.CHAVE_MVTO = N.CODIGO)
      AND N.CODIGO NOT IN (SELECT COD_NF FROM ${T('principal', 'comis_pgto')}) AND N.CODIGO NOT IN (?)
      AND EXISTS (SELECT 1 FROM ${T('principal', 'mvto_produtos')} M WHERE M.CHAVE_MVTO = N.CODIGO AND M.TIPO = 'F')
    ORDER BY N.DATA_EMISSAO DESC, N.CODIGO DESC LIMIT 1`, [vendas.length ? vendas.map((v) => v.nota) : [0]]);
  if (!nf) { ctx.avisos.push('Comissões: sem nota para a comissão por parcela com itens só da nota.'); return { texto: 'sem parcelada' }; }
  const itens = await u.sql(`SELECT ITEM item, PRODUTO chave, GREATEST(VALOR_UNITARIO * QUANTIDADE - IFNULL(VALOR_DESCONTO, 0), 0.01) total
    FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO = ? AND TIPO = 'F' ORDER BY ITEM`, [nf.nota]);
  const total = r2(itens.reduce((s, i) => s + Number(i.total), 0));
  const valores = [r2(total * 0.3), r2(total * 0.3)];
  valores.push(r2(total - valores[0] - valores[1]));
  const titulos = [];
  const padrao = await padraoReceber();
  for (let p = 0; p < 3; p++) {
    titulos.push(await u.inserir('financeiro', 'ct_receb', [{
      ...padrao, FILIAL: 1, DOCUMENTO: `COMIS-PARC-DEMO-${p + 1}`, CLIENTE: nf.cliente, VALOR: valores[p], VENCIMENTO: u.dia(-20 + 30 * p), HISTORICO: 'Venda parcelada (demonstração)',
      DATA_LANCAMENTO: u.dia(-50), CHAVE_MVTO: nf.nota, PARCELA: p + 1, VALOR_PAGO: p === 0 ? valores[p] : 0, DATA_PGTO: p === 0 ? u.dia(-20) : '0000-00-00',
      PROVISAO: 'N', DESCONTO: 0, JUROS: 0, ACRESCIMO: 0, AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0, COMPETENCIA: `${u.dia(-50).slice(5, 7)}/${u.dia(-50).slice(0, 4)}`,
    }]));
  }
  await u.inserir('principal', 'comis_pgto', titulos.map((t, p) => ({
    COD_NF: nf.nota, VEND: PATRICIA, COD_REC: t, BASE: valores[p], COMISSAO: r2(valores[p] * 0.04), comis_paga: 0, DATA_PGTO: '0000-00-00',
    LIBERADO: p === 0 ? 'S' : 'N', DATA_LIB: p === 0 ? mes(10) : '0000-00-00', TIPO_LIB: 'A', DATA_CADASTRO: mes(3), VENCIMENTO: mes(24), SINCRONIZADO: MARCA,
  })));
  // Itens da nota inteira (sem o título): a comissão de 4% de cada produto
  await u.inserir('principal', 'comis_ger', itens.map((i) => ({
    COD_PED: 0, COD_NF: nf.nota, VEND: PATRICIA, ITEM: i.item, TIPO: 'P', CHAVE: i.chave, BASE: r2(Number(i.total)), COMISSAO: r2(Number(i.total) * 0.04),
    CONTA_RECEBER_ID: null, SINCRONIZADO: MARCA,
  })));
  // Acerta o arredondamento: a soma das parcelas igual à soma dos itens
  const [soma] = await u.sql(`SELECT ROUND(SUM(COMISSAO), 2) c FROM ${T('principal', 'comis_ger')} WHERE COD_NF = ? AND VEND = ?`, [nf.nota, PATRICIA]);
  const ultimas = await u.sql(`SELECT CODIGO c, COMISSAO v FROM ${T('principal', 'comis_pgto')} WHERE COD_NF = ? AND VEND = ? ORDER BY COD_REC`, [nf.nota, PATRICIA]);
  const dif = r2(Number(soma.c) - ultimas.reduce((s, x) => s + Number(x.v), 0));
  if (dif) await u.sql(`UPDATE ${T('principal', 'comis_pgto')} SET COMISSAO = COMISSAO + ? WHERE CODIGO = ?`, [dif, ultimas[ultimas.length - 1].c]);
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'vend_nf')} (COD_NF, VENDEDOR, SEQ, COMISSIONADO, SINCRONIZADO)
    SELECT ?, ?, IFNULL((SELECT MAX(SEQ) FROM ${T('principal', 'vend_nf')} X WHERE X.COD_NF = ?), 0) + 1, 'S', ? FROM DUAL`, [nf.nota, PATRICIA, nf.nota, MARCA]).catch(() => {});
  await u.sql(`UPDATE ${T('principal', 'vend_nf')} SET BASE_PROD = ?, COMIS_PROD = ? WHERE COD_NF = ? AND VENDEDOR = ?`, [total, Number(soma.c), nf.nota, PATRICIA]);
  return { pagar: ultimas[0].c, texto: `nota ${nf.nota} em 3 parcelas com itens só da nota (1ª paga)` };
}

/*
 * "Contas a receber do vendedor" (opção do relatório): uma cliente fictícia com o mesmo CPF da Patrícia (a vendedora que
 * também compra) e quatro títulos a receber: três pendentes e um recebido.
 */
async function gerarContasReceberVendedor() {
  const T = u.T;
  const [vend] = await u.sql(`SELECT CPF cpf, NOME nome FROM ${T('publico', 'cad_vend')} WHERE CODIGO = ?`, [PATRICIA]);
  if (!vend || !String(vend.cpf || '').replace(/\D/g, '')) return 'sem CPF da vendedora';
  let [cli] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE REPLACE(REPLACE(CPF, '.', ''), '-', '') = ? ORDER BY CODIGO LIMIT 1`, [String(vend.cpf).replace(/\D/g, '')]);
  if (!cli) {
    const [modelo] = await u.sql(`SELECT CIDADE, ESTADO, PAIS, CEP, BAIRRO FROM ${T('publico', 'cad_clie')} WHERE IFNULL(CIDADE, '') <> '' ORDER BY CODIGO LIMIT 1`);
    const codigo = await u.inserir('publico', 'cad_clie', [{
      FIS_JUR: 'F', NOME: vend.nome, APELIDO: vend.nome, CPF: vend.cpf, CONTRIB: 'N', ATAC_VAREJO: 'V', ATIVO: 'S', DATA_CADASTRO: u.dia(-300),
      ENDERECO: 'Rua das Acácias', NUMERO: '120', BAIRRO: (modelo && modelo.BAIRRO) || 'Centro', CIDADE: modelo ? modelo.CIDADE : '', ESTADO: modelo ? modelo.ESTADO : 'PR',
      PAIS: (modelo && modelo.PAIS) || '1058', CEP: (modelo && modelo.CEP) || '', EMAIL: u.emailDe(vend.nome),
      OBSERVACOES: '', OBS_BANCARIA: '', OBS_COMERCIAL1: '', OBS_COMERCIAL2: '', OBS_COMERCIAL3: '', OBS_PESSOAL: '',
    }]);
    cli = { c: codigo };
  }
  const padrao = await padraoReceber();
  const titulo = (n, valor, venc, pago) => ({
    ...padrao, FILIAL: 1, DOCUMENTO: `CRV-DEMO-${n}`, CLIENTE: cli.c, VALOR: valor, VENCIMENTO: venc, HISTORICO: 'Compra da vendedora (demonstração)',
    DATA_LANCAMENTO: u.dia(-40), CHAVE_MVTO: 0, PARCELA: n, VALOR_PAGO: pago ? valor : 0, DATA_PGTO: pago ? u.dia(-10) : '0000-00-00', PROVISAO: 'N',
    DESCONTO: 0, JUROS: 0, ACRESCIMO: 0, AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0, COMPETENCIA: `${u.dia(-40).slice(5, 7)}/${u.dia(-40).slice(0, 4)}`,
  });
  for (const t of [titulo(1, 389.9, u.dia(-10), true), titulo(2, 389.9, u.dia(20), false), titulo(3, 389.9, u.dia(50), false), titulo(4, 245, u.dia(35), false)]) {
    await u.inserir('financeiro', 'ct_receb', [t]);
  }
  return `cliente ${cli.c} com o CPF da vendedora e 4 títulos a receber`;
}

/*
 * Regras de comissão para o "Recalcular pela regra" das Comissões por item (motor de cálculo da API): uma geral de 3%,
 * uma de 5% só da Patrícia (7) e uma de 2% da venda com indicação (base inteira para cada um), mais as transações de venda gerando comissão (no demo vinham vazias, e o cálculo só
 * entra nas notas de transação com comissão). Marcadas com SINCRONIZADO = 8; reexecutável. Tudo fictício.
 */
async function gerarRegras() {
  const T = u.T;
  const antigas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'regras_comis')} WHERE SINCRONIZADO = ?`, [MARCA])).map((x) => x.c);
  if (antigas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'itens_regra_comis')} WHERE REGRA IN (?)`, [antigas]);
    await u.sql(`DELETE FROM ${T('principal', 'regras_comis')} WHERE CODIGO IN (?)`, [antigas]);
  }
  await u.sql(`UPDATE ${T('principal', 'transacoes')} SET COMISSAO = 'S' WHERE TIPO = 'V' AND ENT_SAI = 'S' AND IFNULL(COMISSAO, '') = ''`);
  const nova = async (campos) => {
    const r = await u.sql(`INSERT INTO ${T('principal', 'regras_comis')} SET ?`, [{ SINCRONIZADO: MARCA, INCIDENCIA: 100, ...campos }]);
    return r.insertId;
  };
  await nova({ DESCRICAO: 'Comissão geral de produtos e serviços', COMISSAO: 3 });
  const patricia = await nova({ DESCRICAO: 'Vendedora Patrícia: comissão diferenciada', COMISSAO: 5, APLIC_VEND: 'E' });
  await u.sql(`INSERT INTO ${T('principal', 'itens_regra_comis')} (TIPO, COD_ITEM, AUX, REGRA, SINCRONIZADO) VALUES ('V', ?, 0, ?, ?)`, [PATRICIA, patricia, MARCA]);
  // Venda com indicação (vendedor + indicação na nota): só a regra de indicação vale, com a base inteira para cada um
  await nova({ DESCRICAO: 'Venda com indicação: 2% para cada um', COMISSAO: 2, INDICACAO: 'S', VENDA_COMPART: 'C', BASE_COMPART: 'R' });
  return '3 regras de comissão';
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log(`Comissões: ${await gerar(ctx)}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar, gerarRegras };
