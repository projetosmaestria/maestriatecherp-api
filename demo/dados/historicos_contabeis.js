// Contábil > Histórico contábil: históricos fictícios para a listagem, o cadastro, "Onde é usado", a exclusão bloqueada
// e o aviso de código relacional repetido (prints da wiki). Roda depois de dados/lotes_contabeis.js (os lançamentos
// demo já usam os históricos 9201 a 9205 de dados/parametros_imobiliaria.js).
//   - históricos pela API (histórico de alterações real), um deles corrigido depois ("Provisao de ferias");
//   - "Recebimento de clientes" e "Pagamento a fornecedores" nas contas movimento do Banco do Brasil e do Sicredi;
//     "Transferência entre contas" na conta de transferências (recebimento e pagamento);
//   - juros, multas e descontos nos parâmetros da integração contábil da empresa 1;
//   - "Transferência entre contas" com o mesmo código relacional de "Tarifas bancárias" (aviso da tela);
//   - "Ajuste de saldo de abertura" sem uso (pode ser excluído).
// Reexecutável: histórico que já existe (pela descrição) não é criado de novo; os vínculos são regravados.
const u = require('./util');

const HISTORICOS = [
  // descrição, código relacional, imprimir a descrição antes do complemento
  ['Pagamento a fornecedores', '201', 'N'],
  ['Recebimento de clientes', '202', 'N'],
  ['Juros pagos por atraso', '210', 'N'],
  ['Multas pagas por atraso', '211', 'N'],
  ['Descontos obtidos de fornecedores', '212', 'N'],
  ['Tarifas bancárias', '220', 'S'],
  ['Transferência entre contas', '220', 'N'],
  ['Folha de pagamento do mês', '230', 'S'],
  ['Provisão de férias e 13º salário', '231', 'S'],
  ['Ajuste de saldo de abertura', '240', 'N'],
];
// Criado com a grafia errada e corrigido pela API (o histórico de alterações mostra a correção)
const CORRIGIDO = { de: ['Provisao de ferias', '0', 'N'], para: 'Provisão de férias e 13º salário' };

async function gerar(ctx) {
  const T = u.T;
  for (const tabela of ['contabil_historico', 'contabil_parametros']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push(`Histórico contábil: o banco demo não tem a tabela ${tabela}.`); return; }
  }

  const porDescricao = async (descricao) => {
    const [h] = await u.sql(`SELECT ID_HISTORICO id FROM ${T('principal', 'contabil_historico')} WHERE TRIM(DESCRICAO) = ? LIMIT 1`, [descricao]);
    return h ? Number(h.id) : 0;
  };
  const codigos = {};
  for (const [descricao, relacional, imprimir] of HISTORICOS) {
    let id = await porDescricao(descricao);
    if (!id && descricao === CORRIGIDO.para) {
      // Cria com a grafia errada e corrige (duas linhas no histórico de alterações)
      const [d, r, i] = CORRIGIDO.de;
      const criado = (await porDescricao(d)) || u.idDe(await u.api('POST', '/contabil_historico', { descricao: d, cod_relacional: r, imprimir_descricao: i }, { tolerar: true }), 'numero');
      if (criado) {
        await u.api('PUT', `/contabil_historico/${criado}`, { descricao, cod_relacional: relacional, imprimir_descricao: imprimir }, { tolerar: true });
        id = criado;
      }
    }
    if (!id) id = u.idDe(await u.api('POST', '/contabil_historico', { descricao, cod_relacional: relacional, imprimir_descricao: imprimir }, { tolerar: true }), 'numero') || 0;
    codigos[descricao] = id;
  }
  if (Object.values(codigos).some((c) => !c)) {
    ctx.avisos.push('Histórico contábil: nem todos os históricos foram gravados pela API (ver as falhas).');
    return;
  }

  // Contas movimento com histórico padrão no recebimento e no pagamento
  const conta = async (nome) => {
    const [c] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_mvto')} WHERE NOME = ? LIMIT 1`, [nome]);
    return c ? Number(c.CODIGO) : 0;
  };
  const vinculos = [
    ['Banco do Brasil - conta corrente', 'Recebimento de clientes', 'Pagamento a fornecedores'],
    ['Sicredi - conta corrente', 'Recebimento de clientes', 'Pagamento a fornecedores'],
    ['Transferências entre contas', 'Transferência entre contas', 'Transferência entre contas'],
  ];
  let contas = 0;
  for (const [nome, receber, pagar] of vinculos) {
    const codigo = await conta(nome);
    if (!codigo) { ctx.avisos.push(`Histórico contábil: conta movimento "${nome}" não encontrada.`); continue; }
    await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} SET LIG_ID_HISTORICO = ?, LIG_ID_HISTORICO_PAGAR = ? WHERE CODIGO = ?`, [codigos[receber], codigos[pagar], codigo]);
    contas += 1;
  }

  // Parâmetros da integração contábil da empresa 1: juros, multas e descontos
  const param = {
    ID_HISTO_JUROS_PAGOS: codigos['Juros pagos por atraso'],
    ID_HISTO_MULTAS_PAGOS: codigos['Multas pagas por atraso'],
    ID_HISTO_DESCONTOS_RECEBIDOS: codigos['Descontos obtidos de fornecedores'],
  };
  const [existe] = await u.sql(`SELECT ID FROM ${T('principal', 'contabil_parametros')} WHERE FILIAL = 1 LIMIT 1`);
  if (existe) await u.sql(`UPDATE ${T('principal', 'contabil_parametros')} SET ? WHERE ID = ?`, [param, existe.ID]);
  else await u.inserir('principal', 'contabil_parametros', [{ FILIAL: 1, ...param }]);

  ctx.contagem['Histórico contábil: históricos demo (com 1 alteração e 1 sem uso)'] = HISTORICOS.length;
  ctx.contagem['Histórico contábil: contas movimento com histórico padrão'] = contas;
}

module.exports = { gerar };
