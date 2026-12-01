// Loja de integrações (Parâmetros e Configurações > Parâmetros > Loja de integrações) e menu Integrações.
// Empresa 1: Conciliadora ativada pela loja (pela API, com auditoria) e ligada (etapa da Conciliadora); Correios
// ligado pela flag do desktop (empresas.CORREIO_ATIVO = 1, ainda a refatorar: selo "A refatorar" + "Ligada");
// Mercado Livre ativado na loja antes de ser refeito (registro direto, a API não ativa integração a refatorar).
// Sem a tabela integracao_empresa (script_integracao_empresa.sql) só liga o Correios.
// Sozinho: node demo/dados/integracoes.js
const u = require('./util');

async function gerar(ctx) {
  const T = u.T;
  const [{ empresa }] = await u.sql(`SELECT MIN(FILIAL) empresa FROM ${T('principal', 'empresas')}`);
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET CORREIO_ATIVO = 1 WHERE FILIAL = ?`, [empresa]);
  let ativadas = 1;
  if (await u.existeTabela('principal', 'integracao_empresa')) {
    if (!ctx || !ctx.avisos) await u.prepararApi();
    await u.api('POST', `/integracoes/conciliadora/empresa/${empresa}`, null, { tolerar: true });
    await u.sql(`INSERT IGNORE INTO ${T('principal', 'integracao_empresa')} (EMPRESA_ID, INTEGRACAO, ATIVO, DATA_ATIVACAO, USUARIO_ATIVACAO_ID)
      VALUES (?, 'mercadolivre', 'S', NOW(), 1)`, [empresa]);
    ativadas += 2;
  } else {
    const aviso = 'Integrações: tabela integracao_empresa não existe (aplique scripts_banco/script_integracao_empresa.sql)';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
  }
  if (ctx && ctx.contagem) ctx.contagem['Loja de integrações'] = `${ativadas} ativada(s) na empresa ${empresa}`;
  return ativadas;
}

module.exports = { gerar };

if (require.main === module) {
  gerar().then((qtd) => console.log(`Loja de integrações: ${qtd} integração(ões) ativada(s)`)).then(() => u.fechar())
    .catch((e) => { console.error(e); process.exit(1); });
}
