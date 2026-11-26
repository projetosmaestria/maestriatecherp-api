// Imobiliária > Contratos de locação vencidos: contratos fictícios com o fim da vigência no passado (o demo ainda não
// gera locações pela API; gravados por SQL), com os imóveis já reajustados (último reajuste em locacao_imoveis, com o
// índice do reajuste de aluguel). Cobre o que a tela mostra:
//   - quatro contratos ativos vencidos há tempos diferentes (um com dois imóveis), de duas empresas;
//   - um contrato inativo vencido (não aparece: a tela só mostra os ativos) e um ativo ainda vigente (não aparece).
// Roda depois de imobiliaria.js e empresas.js. Reexecutável: os imóveis "Loja Demo 3xx" e os contratos deles são recriados.
const u = require('./util');

const IMOVEIS = ['Loja Demo 301', 'Loja Demo 302', 'Loja Demo 303', 'Loja Demo 304', 'Loja Demo 305', 'Loja Demo 306', 'Loja Demo 307'];
// [imóveis, empresa, início (dias), fim (dias, negativo = no passado), valor por imóvel, ativo]
const CONTRATOS = [
  [['Loja Demo 301', 'Loja Demo 302'], 1, -1100, -190, 3850, true],
  [['Loja Demo 303'], 1, -760, -42, 2900, true],
  [['Loja Demo 304'], 2, -740, -12, 4100, true],
  [['Loja Demo 305'], 1, -730, 0, 1980, true],
  [['Loja Demo 306'], 1, -900, -120, 2500, false],
  [['Loja Demo 307'], 1, -200, 530, 3300, true],
];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'locacoes')) || !(await u.existeTabela('principal', 'reajuste_aluguel'))) {
    ctx.avisos.push('Contratos vencidos: o banco demo não tem as tabelas de locação.');
    return;
  }
  // Recria os imóveis e os contratos deles
  const antigos = (await u.sql(`SELECT ID_BOX id FROM ${T('principal', 'boxes')} WHERE NUMERO LIKE 'Loja Demo 3%'`)).map((b) => b.id);
  if (antigos.length) {
    const locs = (await u.sql(`SELECT DISTINCT LIG_ID_LOCACAO l FROM ${T('principal', 'locacao_imoveis')} WHERE TIPO_IMOVEL = 'B' AND LIG_ID_IMOVEL IN (?)`, [antigos])).map((r) => r.l);
    if (locs.length) {
      await u.sql(`DELETE FROM ${T('principal', 'locacao_imoveis')} WHERE LIG_ID_LOCACAO IN (?)`, [locs]);
      await u.sql(`DELETE FROM ${T('principal', 'locacoes')} WHERE ID_LOCACAO IN (?)`, [locs]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'boxes')} WHERE ID_BOX IN (?)`, [antigos]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'reajuste_aluguel')} WHERE OBSERVACAO LIKE 'Demo - %'`);

  const [tipo] = await u.sql(`SELECT ID_TIPO FROM ${T('principal', 'box_tipoadmin')} WHERE LIG_ID_FILIAL = 1 ORDER BY ID_TIPO LIMIT 1`);
  await u.inserir('principal', 'boxes', IMOVEIS.map((numero) => ({
    NUMERO: numero, LIG_ID_FILIAL: 1, LIG_ID_TIPOADMIN: tipo ? tipo.ID_TIPO : 0, ENDERECO_END: 'Avenida Central', NUMERO_END: '1200', DATA_CADASTRO: u.dia(-1200),
  })));
  const idBox = Object.fromEntries((await u.sql(`SELECT ID_BOX id, NUMERO numero FROM ${T('principal', 'boxes')} WHERE NUMERO LIKE 'Loja Demo 3%'`)).map((b) => [b.numero, b.id]));

  // Reajuste anual de aluguel (índice aplicado) que os imóveis receberam
  const reajuste = await u.inserir('principal', 'reajuste_aluguel', [{
    ANO_REAJUSTE: Number(u.dia(-400).slice(0, 4)), MES_REAJUSTE: Number(u.dia(-400).slice(5, 7)), VALOR_INDICE: 4.62, ATIVO: 'True',
    OBSERVACAO: 'Demo - reajuste anual', SITUACAO: 'F', DATA_CADASTRO: u.dia(-400), DATA_ALTERACAO: u.dia(-400), LIG_ID_FILIAL: 1,
  }]);

  // Locatários: clientes pessoa jurídica da base (o CNPJ fica na coluna CPF), do fim da lista para não repetir os do faturamento de loja
  const clientes = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE CHAR_LENGTH(REPLACE(REPLACE(REPLACE(COALESCE(CPF, ''), '.', ''), '/', ''), '-', '')) = 14
    ORDER BY CODIGO DESC LIMIT 6`)).map((c) => c.CODIGO);

  for (const [i, [imoveis, filial, inicio, fim, valor, ativo]] of CONTRATOS.entries()) {
    const id = await u.inserir('principal', 'locacoes', [{
      LIG_ID_FILIAL: filial, LIG_ID_LOCATARIO: clientes[i % clientes.length], TOTAL_LOCACAO: valor * imoveis.length, ATIVO: ativo ? 'True' : 'False',
      DATA_VIGENCIA_INICIAL: u.dia(inicio), DATA_VIGENCIA_FINAL: u.dia(fim), DIA_VENCIMENTO: 10, QTDE_PARCELAS: 30, DURACAO_CONTRATO: 2,
      DATA_APROVACAO: u.dia(inicio), DATA_CADASTRO: u.dia(inicio - 10), DATA_ALTERACAO: u.dia(inicio - 10),
    }]);
    await u.inserir('principal', 'locacao_imoveis', imoveis.map((n) => ({
      LIG_ID_LOCACAO: id, LIG_ID_IMOVEL: idBox[n], TIPO_IMOVEL: 'B', VALOR_LOCACAO: valor, MENSAL_ANUAL: 'M',
      VALOR_ULTIMO_REAJUSTE: Math.round((valor / 1.0462) * 100) / 100, DATA_ULTIMO_REAJUSTE: u.dia(-400), LIG_ID_REAJUSTE: reajuste,
    })));
  }
  ctx.contagem['Contratos de locação vencidos'] = CONTRATOS.length;
}

module.exports = { gerar };
