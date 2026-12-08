// Contábil > Plano contábil: plano contábil idêntico ao plano financeiro demo, para a listagem, a prévia, as ações do
// "Mais ações" e os prints da wiki.
//   - parâmetro "Plano contábil idêntico ao plano financeiro" em Sim (como em todos os clientes) e o módulo Contábil
//     liberado (principal.empresas_liberacao, que o demo não tinha): sem os dois, a conta gravada no plano financeiro
//     não é copiada para o plano contábil;
//   - "Sincronizar com o plano financeiro" pela API: copia as contas do plano financeiro (01 a 05) que faltam e liga
//     cada conta do financeiro à cópia (o histórico das contas mostra a inclusão "cópia do plano financeiro");
//   - as contas da Imobiliária (9101 a 9110, dados/parametros_imobiliaria.js) ficam com o código antigo (1.1.01.001),
//     fora do padrão 00.00.000...: aparecem no atalho "Conta superior não cadastrada" e no "Ajustar estrutura do código";
//   - Transferências entre contas (05.01) fora do demonstrativo e do balanço patrimonial, para a coluna Relatórios.
// Reexecutável: a sincronização só copia o que falta e as marcações são regravadas.
const u = require('./util');

async function gerar(ctx) {
  const T = u.T;
  for (const tabela of ['plano_contabil', 'plano_financeiro', 'parametros']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push(`Plano contábil: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET PLANO_IDENTICO = 'S'`);

  if (await u.existeTabela('principal', 'empresas_liberacao')) {
    const [ultima] = await u.sql(`SELECT ID_REGISTRO FROM ${T('principal', 'empresas_liberacao')} ORDER BY VERIFICACAO_DATA DESC, ID_REGISTRO DESC LIMIT 1`);
    if (ultima) await u.sql(`UPDATE ${T('principal', 'empresas_liberacao')} SET CONTABIL = 'True' WHERE ID_REGISTRO = ?`, [ultima.ID_REGISTRO]);
    else await u.inserir('principal', 'empresas_liberacao', [{ LIG_ID_EMPRESA: 1, VERIFICACAO_DATA: u.dia(0), VERIFICACAO_HORA: '08:00:00', CONTABIL: 'True' }]);
  }

  const r = await u.api('POST', '/plano_contabil/sincronizar', {}, { tolerar: true });
  if (!r) { ctx.avisos.push('Plano contábil: a sincronização com o plano financeiro falhou (ver as falhas da API).'); return; }

  await u.sql(`UPDATE ${T('principal', 'plano_contabil')} SET REL_DEMONSTRATIVO = 'F', REL_PATRIMONIO = 'F' WHERE TRIM(COD_CONTABIL) = '05.01'`);
  const [{ total }] = await u.sql(`SELECT COUNT(*) total FROM ${T('principal', 'plano_contabil')}`);
  ctx.contagem['Plano contábil'] = Number(total);
}

module.exports = { gerar };
