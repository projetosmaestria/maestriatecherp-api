// Departamentos (Compras > Cadastros > Departamentos) para os prints da wiki: cores, um inativo, um sem cor, um alterado
// (histórico de alterações real, pela API) e colaboradores vinculados (departamento em uso não pode ser excluído).
// Os departamentos 1 (Vendas) e 2 (Administrativo) vêm de faturamento.js; aqui só ganham cor.
// Pode rodar sozinho (com a API demo no ar): node demo/dados/departamentos.js — não duplica o que já existe.
const u = require('./util');

const NOVOS = [
  { descricao: 'Financeiro', cor: '#2E7D32' },
  { descricao: 'Compras', cor: '#EF6C00' },
  { descricao: 'Logística', cor: '#6D4C41' },
  { descricao: 'Suporte técnico', cor: '#6A1B9A' },
  { descricao: 'Marketing', cor: '#C2185B' },
  { descricao: 'Qualidade' },
  { descricao: 'Recursos humanos', cor: '#757575', ativo: 'N' },
];
// Colaborador -> departamento (pela descrição)
const VINCULOS = { 6: 'Financeiro', 7: 'Compras', 8: 'Logística e expedição', 9: 'Suporte técnico', 10: 'Compras' };

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await u.api('PUT', '/departamento/1', { descricao: 'Vendas', cor: '#1565C0', ativo: 'S' }, { tolerar: true });
  await u.api('PUT', '/departamento/2', { descricao: 'Administrativo', cor: '#455A64', ativo: 'S' }, { tolerar: true });

  const existentes = new Set((await u.sql(`SELECT UPPER(TRIM(DESCRICAO)) d FROM ${T('principal', 'departamento')}`)).map((l) => l.d));
  let criados = 0;
  for (const d of NOVOS) {
    if (existentes.has(d.descricao.toUpperCase()) || (d.descricao === 'Logística' && existentes.has('LOGÍSTICA E EXPEDIÇÃO'))) continue;
    const r = await u.api('POST', '/departamento', { ativo: 'S', ...d }, { tolerar: true });
    if (!r) continue;
    criados++;
    // Alteração pela API: o histórico de alterações do departamento mostra a mudança
    if (d.descricao === 'Logística') await u.api('PUT', `/departamento/${u.idDe(r)}`, { descricao: 'Logística e expedição', cor: d.cor, ativo: 'S' }, { tolerar: true });
  }

  const ids = Object.fromEntries((await u.sql(`SELECT ID, TRIM(DESCRICAO) d FROM ${T('principal', 'departamento')}`)).map((l) => [l.d, l.ID]));
  for (const [colaborador, descricao] of Object.entries(VINCULOS)) {
    if (ids[descricao]) await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET DEPARTAMENTO_ID = ? WHERE CODIGO = ?`, [ids[descricao], Number(colaborador)]);
  }
  // Rafael (3, sem supervisor) consulta grupos e departamentos, sem "Permissões de Acesso" (407.06): print do Acesso Negado
  await u.api('POST', '/permissoes', { colaborador: 3, permissoes: ['407.01', '409.01'] }, { tolerar: true });
  ctx.contagem.departamentos = criados;
  return `${criados} departamento(s) criado(s); cores e colaboradores vinculados`;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log(`Departamentos: ${await gerar(ctx)}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
