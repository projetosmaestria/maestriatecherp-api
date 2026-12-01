// Imobiliária > Ordens de faturamento > Aluguéis: o que a prévia e o faturamento definitivo precisam no demo.
//   - serviços de faturamento no cadastro de serviços (Aluguel, Taxa de administração, Faturamento de loja e IRRF);
//   - parâmetros da Imobiliária das empresas 1 e 2 (contabil_param_imobiliaria): serviços do aluguel, da taxa, do
//     faturamento de loja e do IRRF, e "usar o tipo de recebimento da parcela" desligado (o tipo vem da ordem).
// Sem eles a API recusa a prévia/o faturamento (422 com os parâmetros que faltam), como o SAX desktop.
// Reexecutável: serviço com o mesmo nome e parâmetro da mesma empresa não são criados de novo.
// Roda depois de imobiliaria.js e faturamento_loja.js (ordens e locações fictícias).
const u = require('./util');

const SERVICOS = [
  ['locacao', 'Aluguel'],
  ['taxa_adm', 'Taxa de administração'],
  ['faturloja', 'Faturamento de loja'],
  ['irrf', 'IRRF sobre aluguel'],
];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('publico', 'cad_serv')) || !(await u.existeTabela('principal', 'contabil_param_imobiliaria'))) {
    ctx.avisos.push('Ordens de aluguel: o banco demo não tem cad_serv ou contabil_param_imobiliaria.');
    return;
  }
  const codigos = {};
  for (const [chave, nome] of SERVICOS) {
    const [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_serv')} WHERE APLICACAO = ?`, [nome]);
    if (existe) { codigos[chave] = existe.CODIGO; continue; }
    const [maior] = await u.sql(`SELECT COALESCE(MAX(CODIGO), 0) + 1 AS PROXIMO FROM ${T('publico', 'cad_serv')}`);
    codigos[chave] = maior.PROXIMO;
    await u.inserir('publico', 'cad_serv', [{ CODIGO: maior.PROXIMO, APLICACAO: nome, DATA_CADASTRO: u.dia(-90), ATIVO: 'S' }]);
  }
  for (const filial of [1, 2]) {
    const [existe] = await u.sql(`SELECT ID FROM ${T('principal', 'contabil_param_imobiliaria')} WHERE LIG_ID_FILIAL = ?`, [filial]);
    const dados = {
      IMOBILIARIA_COD_LOCACAO: codigos.locacao, IMOBILIARIA_COD_TAXAADM: codigos.taxa_adm,
      IMOBILIARIA_COD_FATURLOJA: codigos.faturloja, IMOBILIARIA_COD_IRRF: codigos.irrf,
    };
    if (existe) {
      await u.sql(`UPDATE ${T('principal', 'contabil_param_imobiliaria')} SET IMOBILIARIA_COD_LOCACAO = ?, IMOBILIARIA_COD_TAXAADM = ?,
        IMOBILIARIA_COD_FATURLOJA = ?, IMOBILIARIA_COD_IRRF = ? WHERE ID = ?`,
      [dados.IMOBILIARIA_COD_LOCACAO, dados.IMOBILIARIA_COD_TAXAADM, dados.IMOBILIARIA_COD_FATURLOJA, dados.IMOBILIARIA_COD_IRRF, existe.ID]);
    } else {
      await u.inserir('principal', 'contabil_param_imobiliaria', [{ LIG_ID_FILIAL: filial, DATA_CADASTRO: u.dia(-90), CONSIDERAR_TIPRECE_PARCELAS: 'N', ...dados }]);
    }
  }
  // Proprietários das lojas do faturamento de loja (Loja Demo 50x): sem proprietário a prévia não gera lançamentos.
  // Cada loja com um fornecedor fictício (100%); a 501 dividida entre dois (50% / 50%) para mostrar o rateio.
  let socios = 0;
  if (await u.existeTabela('principal', 'box_socios')) {
    const fornecedores = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 3`)).map((f) => f.CODIGO);
    const lojas = await u.sql(`SELECT b.ID_BOX, b.NUMERO FROM ${T('principal', 'boxes')} b WHERE b.NUMERO LIKE 'Loja Demo 50%'
      AND NOT EXISTS (SELECT 1 FROM ${T('principal', 'box_socios')} s WHERE s.LIG_ID_BOX = b.ID_BOX) ORDER BY b.NUMERO`);
    if (fornecedores.length >= 2) {
      const linhas = [];
      lojas.forEach((l, i) => {
        if (l.NUMERO === 'Loja Demo 501') {
          linhas.push({ LIG_ID_BOX: l.ID_BOX, LIG_CODIGO_SOCIO: fornecedores[0], QUOTA_SOCIO: 50, PRINCIPAL: 'True', TAXA_DECIMO_PERC: 10, DATA_CADASTRO: u.dia(-90) });
          linhas.push({ LIG_ID_BOX: l.ID_BOX, LIG_CODIGO_SOCIO: fornecedores[1], QUOTA_SOCIO: 50, PRINCIPAL: 'False', TAXA_DECIMO_PERC: 10, DATA_CADASTRO: u.dia(-90) });
        } else {
          // 502 é da mesma locação da 501: fica com o terceiro fornecedor (o mesmo proprietário com cotas diferentes
          // entre imóveis da mesma locação faz a API recusar o faturamento)
          const socio = l.NUMERO === 'Loja Demo 502' ? fornecedores[fornecedores.length - 1] : fornecedores[i % fornecedores.length];
          linhas.push({ LIG_ID_BOX: l.ID_BOX, LIG_CODIGO_SOCIO: socio, QUOTA_SOCIO: 100, PRINCIPAL: 'True', TAXA_DECIMO_PERC: 10, DATA_CADASTRO: u.dia(-90) });
        }
      });
      if (linhas.length) await u.inserir('principal', 'box_socios', linhas);
      socios = linhas.length;
    } else ctx.avisos.push('Ordens de aluguel: o demo não tem fornecedores para serem os proprietários das lojas.');
  }
  ctx.contagem['Ordens de aluguel (serviços)'] = SERVICOS.length;
  ctx.contagem['Ordens de aluguel (proprietários)'] = socios;
}

module.exports = { gerar };
