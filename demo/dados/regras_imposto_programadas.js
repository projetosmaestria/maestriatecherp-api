// Regras de imposto com vigência (etapa 4 do acesso do contador): uma alteração de regra de Cofins e PIS programada para o
// começo do próximo mês e uma regra nova programada para daqui a dez dias, pela API. Dados fictícios.
// Reexecutável: cancela e apaga as programadas por ele antes de programar de novo.
const u = require('./util');

const NOVA = 'Demo: Cofins e PIS de acessórios (regra programada)';
const ALTERADA = 'Demo saída: PIS/COFINS';

async function gerar(ctx) {
  if (!(await u.existeTabela('principal', 'regra_imposto_alteracao'))) {
    ctx.avisos.push('Regras programadas: o banco demo não tem a tabela regra_imposto_alteracao (script_regra_imposto_alteracao.sql).');
    return;
  }
  await u.sql(`DELETE FROM ${u.T('principal', 'regra_imposto_alteracao')} WHERE DESCRICAO IN (?)`, [[NOVA, ALTERADA]]);
  const [r] = await u.sql(`SELECT CODIGO codigo FROM ${u.T('publico', 'regras_cofins')} WHERE DESCRICAO = ? LIMIT 1`, [ALTERADA]);
  if (!r) { ctx.avisos.push(`Regras programadas: a regra "${ALTERADA}" não existe.`); return; }
  const regra = await u.api('GET', `/regra_cofins/${r.codigo}`);
  const mes = new Date(`${u.dia(0)}T12:00:00`);
  const inicio = new Date(mes.getFullYear(), mes.getMonth() + 1, 1, 12).toLocaleDateString('sv-SE');
  await u.api('PUT', `/regra_cofins/${r.codigo}`, { ...regra, pis: { ...regra.pis, aliquota: 0.65 }, cofins: { ...regra.cofins, aliquota: 3 }, vigencia_inicio: inicio });
  const { codigo, ...nova } = regra;
  await u.api('POST', '/regra_cofins', { ...nova, descricao: NOVA, tipo_trans: 'D', vigencia_inicio: u.dia(10) });
  ctx.contagem['Regras de Cofins e PIS programadas'] = 2;
}

module.exports = { gerar };
