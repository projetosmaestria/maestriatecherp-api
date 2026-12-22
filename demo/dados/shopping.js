// Shopping: módulo liberado à empresa do demo (principal.empresas_liberacao, a mesma liberação que o desktop confere).
// Sem ela, o SAX Web não mostra o módulo Shopping. Os boxes são os imóveis de dados/imobiliaria.js.
// Reexecutável.
const u = require('./util');
const { T } = u;

async function gerar(ctx) {
  if (!await u.existeTabela('principal', 'empresas_liberacao')) {
    ctx.avisos.push('Shopping: tabela empresas_liberacao não encontrada; o módulo fica sem liberação.');
    return;
  }
  await u.sql(`UPDATE ${T('principal', 'empresas_liberacao')} SET SHOPPING = 'True'`);
}

module.exports = { gerar };

if (require.main === module) {
  const ctx = { avisos: [], contagem: {} };
  gerar(ctx).then(() => { console.log('Módulo Shopping liberado no demo.', ctx.avisos.join(' ')); return u.fechar(); })
    .catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
