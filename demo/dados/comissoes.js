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
  ctx.contagem.comissoes = `${linhas.length} comissões, ${pagar.length} pagas em ${titulos} título(s)`;
  return ctx.contagem.comissoes;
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
