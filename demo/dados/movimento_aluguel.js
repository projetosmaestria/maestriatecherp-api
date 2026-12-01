// Imobiliária > Relatórios gerenciais > Movimento de aluguel por período: além das ordens de aluguel já criadas pelos
// outros módulos ("Dezembro/..." das lojas e "Demo - aluguéis das salas", com duas parcelas da mesma locação na ordem e
// faturamento de loja no serviço 3), uma ordem do mês atual "Demo Movimento - aluguéis MM/AAAA", em prévia, na Loja Demo
// 503 (locação 81, proprietário 3) e na Loja Demo 504 (locação 82, proprietário 1):
//   - locação 81: DUAS parcelas no mesmo mês (atrasada e a do mês), a segunda com desconto; taxa de administração,
//     I.R. e um lançamento extra de outro serviço (Res sperata, serviço 8); um título a receber por parcela;
//   - locação 82: a parcela com desconto e o faturamento de loja (serviço 3), num título só.
// Reexecutável: a ordem "Demo Movimento ...", o movimento, as ligações e os títulos "DEMO-MOV-..." são recriados.
const u = require('./util');

const PREFIXO = 'Demo Movimento';

async function limpar(T) {
  const ordens = (await u.sql(`SELECT ID_ORDEM id FROM ${T('principal', 'ordens_locacao_parcelas')} WHERE DESCRICAO LIKE ?`, [`${PREFIXO}%`])).map((o) => o.id);
  if (ordens.length) {
    await u.sql(`DELETE FROM ${T('principal', 'locacao_ct_receb')} WHERE LIG_ID_ORDEM_LOCACAO IN (?)`, [ordens]);
    await u.sql(`DELETE FROM ${T('principal', 'mvto_locacoes')} WHERE LIG_ID_ORDEM IN (?)`, [ordens]);
    await u.sql(`DELETE FROM ${T('principal', 'ordens_locacao_parcelas')} WHERE ID_ORDEM IN (?)`, [ordens]);
  }
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE 'DEMO-MOV-%'`);
}

/** Copia o título base (todas as colunas) com os campos trocados. */
async function titulo(T, base, campos) {
  const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'ct_receb' AND EXTRA NOT LIKE '%auto_increment%'`,
    [`${u.PREFIXO}_financeiro`])).map((x) => x.c);
  const valores = cols.map((c) => (campos[c] !== undefined ? '?' : `\`${c}\``));
  const params = cols.filter((c) => campos[c] !== undefined).map((c) => campos[c]);
  const r = await u.sql(`INSERT INTO ${T('financeiro', 'ct_receb')} (${cols.map((c) => `\`${c}\``).join(', ')}) SELECT ${valores.join(', ')}
    FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO = ?`, [...params, base]);
  return r.insertId;
}

async function gerar(ctx) {
  const T = u.T;
  for (const [banco, tabela] of [['principal', 'ordens_locacao_parcelas'], ['principal', 'mvto_locacoes'], ['principal', 'locacao_ct_receb']]) {
    if (!(await u.existeTabela(banco, tabela))) { ctx.avisos.push(`Movimento de aluguel: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  await limpar(T);
  const locacoes = await u.sql(`SELECT ID_LOCACAO id, LIG_ID_LOCATARIO locatario FROM ${T('principal', 'locacoes')} WHERE ID_LOCACAO IN (81, 82)`);
  const [base] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE 'LojaDem/%' ORDER BY CODIGO LIMIT 1`);
  if (locacoes.length < 2 || !base) { ctx.avisos.push('Movimento de aluguel: rode antes os módulos das lojas (locações 81 e 82 e os títulos LojaDem).'); return; }
  const locatario = Object.fromEntries(locacoes.map((l) => [l.id, l.locatario]));

  const hoje = new Date(u.dia(0) + 'T12:00:00');
  const ano = hoje.getFullYear();
  const mes = hoje.getMonth() + 1;
  const mm = String(mes).padStart(2, '0');
  const ini = `${ano}-${mm}-01`;
  const fim = `${ano}-${mm}-${String(new Date(ano, mes, 0).getDate()).padStart(2, '0')}`;
  const venc = `${ano}-${mm}-10`;
  const ordem = await u.inserir('principal', 'ordens_locacao_parcelas', [{
    DESCRICAO: `${PREFIXO} - aluguéis ${mm}/${ano}`, LIG_ID_FILIAL: 1, VENCIMENTO_INICIAL: ini, VENCIMENTO_FINAL: fim, SITUACAO: 'P',
    DATA_CADASTRO: u.dia(-2), DATA_ALTERACAO: u.dia(-2), DATA_REFER_FATUR: ini,
  }]);

  const comum = { EXERCICIO: ano, COMPETENCIA: mes, TIPO_IMOVEL: 'B', DATA_LANCAMENTO: u.dia(-2), VENCIMENTO: venc, DEFINITIVO: 'N', LIG_ID_ORDEM: ordem, REPASSAR: 'N', OBSERVACAO: '' };
  const l81 = { ...comum, LIG_ID_LOCACAO: 81, LIG_ID_IMOVEL: 100, LIG_ID_PROPRIETARIO: 3, IMOVEIS_AGRUPADOS: 'Loja Demo 503' };
  const l82 = { ...comum, LIG_ID_LOCACAO: 82, LIG_ID_IMOVEL: 101, LIG_ID_PROPRIETARIO: 1, IMOVEIS_AGRUPADOS: 'Loja Demo 504' };
  const lanc = [
    // locação 81: duas parcelas no mesmo mês (a atrasada e a do mês, com desconto de pontualidade)
    { ...l81, LIG_ID_SERVICO: 1, TIPO_LANCAMENTO: 'P', DEB_CRE: 'C', PARCELA: 17, VALOR_ALUGUEL: 4500, VALOR_DESCONTO: 0, VALOR: 4500, OBSERVACAO: 'Parcela atrasada do mês anterior' },
    { ...l81, LIG_ID_SERVICO: 1, TIPO_LANCAMENTO: 'P', DEB_CRE: 'C', PARCELA: 18, VALOR_ALUGUEL: 4500, VALOR_DESCONTO: 225, VALOR: 4275 },
    { ...l81, LIG_ID_SERVICO: 2, TIPO_LANCAMENTO: 'X', DEB_CRE: 'D', PARCELA: 18, VALOR_ALUGUEL: 0, VALOR_DESCONTO: 0, VALOR: 427.5 },
    { ...l81, LIG_ID_SERVICO: 4, TIPO_LANCAMENTO: 'IR', DEB_CRE: 'D', PARCELA: 18, VALOR_ALUGUEL: 0, VALOR_DESCONTO: 0, VALOR: 312.4 },
    { ...l81, LIG_ID_SERVICO: 8, TIPO_LANCAMENTO: 'EX', DEB_CRE: 'C', PARCELA: 0, VALOR_ALUGUEL: 0, VALOR_DESCONTO: 0, VALOR: 850, OBSERVACAO: 'Res sperata - parcela 3 de 10' },
    // locação 82: parcela com desconto e o faturamento de loja
    { ...l82, LIG_ID_SERVICO: 1, TIPO_LANCAMENTO: 'P', DEB_CRE: 'C', PARCELA: 41, VALOR_ALUGUEL: 6100, VALOR_DESCONTO: 305, VALOR: 5795 },
    { ...l82, LIG_ID_SERVICO: 2, TIPO_LANCAMENTO: 'X', DEB_CRE: 'D', PARCELA: 41, VALOR_ALUGUEL: 0, VALOR_DESCONTO: 0, VALOR: 579.5 },
    { ...l82, LIG_ID_SERVICO: 3, TIPO_LANCAMENTO: 'FT', DEB_CRE: 'C', PARCELA: 0, VALOR_ALUGUEL: 0, VALOR_DESCONTO: 0, VALOR: 1240, OBSERVACAO: 'Faturamento de loja do mês anterior' },
  ];
  const ids = [];
  for (const l of lanc) ids.push(await u.inserir('principal', 'mvto_locacoes', [l]));

  // Títulos a receber: um por parcela da locação 81 (o extra entra no da parcela do mês) e um só na locação 82
  const titulos = [
    { doc: 'DEMO-MOV-081/17', locacao: 81, valor: 4500, liga: [0] },
    { doc: 'DEMO-MOV-081/18', locacao: 81, valor: 4275 + 850 - 312.4, liga: [1, 4] },
    { doc: 'DEMO-MOV-082/41', locacao: 82, valor: 5795 + 1240, liga: [5, 7] },
  ];
  for (const x of titulos) {
    const codigo = await titulo(T, base.CODIGO, {
      DOCUMENTO: x.doc, CLIENTE: locatario[x.locacao], FILIAL: 1, VALOR: Math.round(x.valor * 100) / 100, VALOR_PAGO: 0, DATA_PGTO: '0000-00-00',
      VENCIMENTO: venc, DATA_LANCAMENTO: u.dia(-2), PARCIAL: 'N', JUROS: 0, VALOR_MULTA: 0, DESCONTO: 0, CARTORIO: '0000-00-00',
    });
    for (const i of x.liga) {
      const l = lanc[i];
      await u.inserir('principal', 'locacao_ct_receb', [{
        LIG_CODIGO_CT_RECEB: codigo, LIG_ID_MVTO_LOCA: ids[i], LIG_ID_ORDEM_LOCACAO: ordem, LIG_ID_PROPRIETARIO: l.LIG_ID_PROPRIETARIO, BAIXA_PARCIAL: 'N',
        SITUACAO_REPASSE: 'A', LIG_ID_LOCACAO: l.LIG_ID_LOCACAO, LIG_ID_IMOVEL: l.LIG_ID_IMOVEL,
      }]);
    }
  }
  ctx.contagem['Movimento de aluguel: lançamentos da ordem do mês'] = lanc.length;
  ctx.contagem['Movimento de aluguel: títulos gerados'] = titulos.length;
}

module.exports = { gerar };
