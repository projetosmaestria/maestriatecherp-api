// Composição de outras despesas acessórias (pela API, para o histórico ter alterações reais):
//   - oito despesas de importação: aduaneiras, IOF e outras; uma alterada (histórico) e uma inativada;
//   - quatro notas de entrada de fornecedor do demo (1 a 4) com a composição gravada como o desktop grava (desp_fatur)
//     e as outras despesas, a despesa aduaneira e o IOF da nota somados — mostram "Faturamentos que usam esta despesa",
//     as colunas de uso e a exclusão bloqueada (409); "Seguro internacional" nunca foi usada (exclusão permitida);
//   - uma nota de entrada lançada PELA API (POST /faturamentos) com a composição, como a tela Lançar nota de entrada:
//     a API soma no total, reparte outras despesas, aduaneira e IOF entre os itens e grava a composição;
//   - o Rafael (3) só consulta (353.01): "Nova despesa", "Editar" e "Remover" mostram o Acesso Negado.
// Reexecutável: o que já existe (pela descrição) não é criado de novo; a nota que já tem composição não é alterada.
const u = require('./util');

const DESPESAS = [
  { descricao: 'Taxa Siscomex', tipo: 'A' },
  { descricao: 'AFRMM (Marinha Mercante)', tipo: 'A' },
  { descricao: 'Desembaraço aduaneiro', tipo: 'A' },
  { descricao: 'Armazenagem portuária', tipo: 'A', depois: { descricao: 'Armazenagem no porto' } },
  { descricao: 'Taxa de liberação de BL', tipo: 'A', depois: { situacao: 'I' } },
  { descricao: 'IOF sobre câmbio', tipo: 'I' },
  { descricao: 'PIS-Importação', tipo: 'O' },
  { descricao: 'Seguro internacional', tipo: 'O' },
];

// Notas do demo (entradas de fornecedor) e a composição de cada uma: [descrição, valor]
const USOS = [
  [1, [['Taxa Siscomex', 154.23], ['AFRMM (Marinha Mercante)', 212.4], ['IOF sobre câmbio', 38.1], ['PIS-Importação', 71.92]]],
  [2, [['Taxa Siscomex', 154.23], ['Desembaraço aduaneiro', 480], ['Taxa de liberação de BL', 95]]],
  [3, [['Taxa Siscomex', 185.0], ['Armazenagem no porto', 320.5], ['PIS-Importação', 88.4]]],
  [4, [['AFRMM (Marinha Mercante)', 130.75], ['Desembaraço aduaneiro', 450]]],
];

async function gerar(ctx) {
  const T = u.T;
  const tabela = T('principal', 'comp_outras_desp');

  let criadas = 0;
  for (const d of DESPESAS) {
    const descricaoFinal = (d.depois && d.depois.descricao) || d.descricao;
    const [existe] = await u.sql(`SELECT CODIGO FROM ${tabela} WHERE DESCRICAO IN (?, ?)`, [d.descricao, descricaoFinal]);
    if (existe) continue;
    const { depois, ...corpo } = d;
    const r = await u.api('POST', '/composicao_despesa/', corpo);
    if (depois) await u.api('PUT', `/composicao_despesa/${r.codigo}`, { ...corpo, ...depois });
    criadas++;
  }

  const codigos = Object.fromEntries((await u.sql(`SELECT CODIGO, DESCRICAO, TIPO FROM ${tabela}`)).map((l) => [l.DESCRICAO, l]));
  let notas = 0;
  for (const [nota, itens] of USOS) {
    const [jaTem] = await u.sql(`SELECT 1 FROM ${T('principal', 'desp_fatur')} WHERE FATUR = ?`, [nota]);
    const [existeNota] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE CODIGO = ?`, [nota]);
    if (jaTem || !existeNota) continue;
    let aduaneira = 0; let iof = 0; let total = 0;
    for (const [descricao, valor] of itens) {
      const d = codigos[descricao];
      await u.sql(`INSERT INTO ${T('principal', 'desp_fatur')} (DESPESA, FATUR, VALOR) VALUES (?, ?, ?)`, [d.CODIGO, nota, valor]);
      if (d.TIPO === 'A') aduaneira += valor;
      if (d.TIPO === 'I') iof += valor;
      total += valor;
    }
    // Como o desktop: o total da composição vai para outras despesas da nota (e para o total), com a parte aduaneira e o IOF
    await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET VALOR_OUTRAS_DESPESAS = ?, DESP_ADUAN = ?, IOF = ?, TOTAL_NF = TOTAL_NF + ? WHERE CODIGO = ?`,
      [total.toFixed(2), aduaneira.toFixed(2), iof.toFixed(2), total.toFixed(2), nota]);
    notas++;
  }

  // Nota de entrada com a composição pela API (a mesma gravação da tela Lançar nota de entrada)
  const OBS = 'Demonstração: importação com composição de outras despesas';
  const [jaLancada] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [OBS]);
  const [serie] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} ORDER BY CODIGO LIMIT 1`);
  const produtos = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE TIPO = 0 AND IFNULL(BLOQ_RECALC, 'N') <> 'S'
    AND IFNULL(CONTR_LOTE_SERIE, 'N') <> 'S' ORDER BY CODIGO LIMIT 2`).catch(() => []);
  if (!jaLancada && serie && produtos.length === 2) {
    const composicao = [['Taxa Siscomex', 154.23], ['AFRMM (Marinha Mercante)', 98.6], ['IOF sobre câmbio', 21.4], ['PIS-Importação', 45.77]]
      .filter(([descricao]) => codigos[descricao]).map(([descricao, valor]) => ({ despesa: codigos[descricao].CODIGO, valor }));
    const outras = composicao.reduce((t, d) => t + d.valor, 0);
    await u.api('POST', '/faturamentos', {
      filial: 1, serie: serie.CODIGO, transacao: 2, cli_for: 'F', codigo_cli_for: 2, setor_id: 1, vendedor_id: 1,
      dt_saida_entrada: u.dia(-5), observacoes: OBS,
      itens: [
        { produto_id: produtos[0].CODIGO, quantidade: 4, valor_unitario: 250 },
        { produto_id: produtos[1].CODIGO, quantidade: 10, valor_unitario: 42.5, valor_desconto: 25 },
      ],
      valor_outras_despesas: Number(outras.toFixed(2)), composicao_despesas: composicao,
      contas_pagar: [{ valor: Number((1400 + outras).toFixed(2)), vencimento: u.dia(25) }],
    });
    notas++;
  }

  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (3, '353.01')`);

  ctx.contagem['Composição de outras despesas'] = criadas;
  ctx.contagem['Notas com a composição'] = notas;
}

module.exports = { gerar };
