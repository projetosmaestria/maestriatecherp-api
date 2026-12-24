// Regras de imposto com vigência (etapa 4 do acesso do contador), pela API: uma alteração de regra de Cofins e PIS e uma de
// contribuição previdenciária programadas para o começo do próximo mês, e uma regra nova de cada imposto programada para
// daqui a dez dias. As programadas não mudam o cálculo das notas do demo. Dados fictícios.
// Reexecutável: cancela e apaga as programadas por ele antes de programar de novo.
const u = require('./util');

const COFINS = 'Demo saída: PIS/COFINS';
const CPRB = 'Demo: CPRB do transporte rodoviário de cargas';
// Só vale para conhecimento de transporte: não entra nas notas do demo
const REGRA_CPRB = { descricao: CPRB, aliquota: 1.5, vigencia: { inicio: '2026-01-01' }, tipo_transacao: 'H', emitente: { origem: 'BR', regime: 'N' }, produtos: { tipo: 'N' } };
const NOVAS = [
  ['/regra_cfop', 'regras_cfop', { ent_sai: 'S', cfop: '119', descricao: 'Demo: venda entregue ao destinatário por conta do comprador' }],
  ['/regra_fcp', 'regras_fcp', { descricao: 'Demo: FCP de Alagoas', tipo_trans: 'V', uf_dest: 'AL', consumidor_final: 'S', aplic_prod: 'G', aliquota: '1' }],
  ['/regra_iss', 'regras_issqn', { descricao: 'Demo: ISS retido em Santa Catarina', tipo_trans: 'V', regime_emit: 'N', uf_dest: 'SC', aplic_serv: 'G', aliq_issqn: '3', resp_retencao_iss: 'T' }],
];
const NOVA_COFINS = 'Demo: Cofins e PIS de acessórios (regra programada)';

const codigoDa = async (tabela, descricao) => {
  const [r] = await u.sql(`SELECT CODIGO codigo FROM ${u.T('publico', tabela)} WHERE DESCRICAO = ? LIMIT 1`, [descricao]);
  return r ? r.codigo : 0;
};

async function gerar(ctx) {
  if (!(await u.existeTabela('principal', 'regra_imposto_alteracao'))) {
    ctx.avisos.push('Regras programadas: o banco demo não tem a tabela regra_imposto_alteracao (script_regra_imposto_alteracao.sql).');
    return;
  }
  const descricoes = [NOVA_COFINS, COFINS, CPRB, ...NOVAS.map(([, , r]) => (r.cfop ? `${r.cfop} ${r.descricao}` : r.descricao))];
  await u.sql(`DELETE FROM ${u.T('principal', 'regra_imposto_alteracao')} WHERE DESCRICAO IN (?)`, [descricoes]);
  const mes = new Date(`${u.dia(0)}T12:00:00`);
  const inicio = new Date(mes.getFullYear(), mes.getMonth() + 1, 1, 12).toLocaleDateString('sv-SE');
  let programadas = 0;

  const cofins = await codigoDa('regras_cofins', COFINS);
  if (cofins) {
    const { codigo, ...regra } = await u.api('GET', `/regra_cofins/${cofins}`);
    await u.api('PUT', `/regra_cofins/${codigo}`, { ...regra, pis: { ...regra.pis, aliquota: 0.65 }, cofins: { ...regra.cofins, aliquota: 3 }, vigencia_inicio: inicio });
    await u.api('POST', '/regra_cofins', { ...regra, descricao: NOVA_COFINS, tipo_trans: 'D', vigencia_inicio: u.dia(10) });
    programadas += 2;
  } else ctx.avisos.push(`Regras programadas: a regra "${COFINS}" não existe.`);

  const cprb = await codigoDa('regras_contribprev', CPRB) || (await u.api('POST', '/regra_contribprev', REGRA_CPRB)).codigo;
  await u.api('PUT', `/regra_contribprev/${cprb}`, { ...REGRA_CPRB, aliquota: 1.2, vigencia_inicio: inicio });
  programadas += 1;

  for (const [rota, tabela, regra] of NOVAS) {
    if (await codigoDa(tabela, regra.descricao)) continue; // já aplicada numa execução anterior
    await u.api('POST', rota, { ...regra, vigencia_inicio: u.dia(10) });
    programadas += 1;
  }
  ctx.contagem['Regras de imposto programadas'] = programadas;
}

module.exports = { gerar };
