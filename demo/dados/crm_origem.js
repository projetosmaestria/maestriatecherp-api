// Origem do cliente no CRM (mídia, campanha e evento em crm_midias, crm_campanhas e crm_eventos, vinculados ao cadastro
// do cliente em cad_clie.MIDIA_CRM_ID / CAMPANHA_CRM_ID / EVENTO_CRM_ID) para o filtro avançado e as colunas das
// listagens de Vendas. Tudo fictício; os clientes são os do gerador de clientes (os que têm venda primeiro).
// Sozinho: node demo/dados/crm_origem.js [--limpar]
const u = require('./util');

const MIDIAS = ['Instagram', 'Google', 'Indicação', 'Feira'];
const CAMPANHAS = [['Black Friday 2026', '2026-11-01', '2026-11-30'], ['Reforma de verão', '2026-09-01', '2026-12-20']];
// [descrição, mídia, campanha]
const EVENTOS = [['Feira da Construção Maringá', 'Feira', null], ['Live de lançamento', 'Instagram', 'Reforma de verão'], ['Anúncio de pesquisa', 'Google', 'Black Friday 2026']];
// Ciclo aplicado aos clientes: [mídia, campanha, evento] (null = sem vínculo, 0 como o desktop)
const ORIGENS = [
  ['Instagram', 'Reforma de verão', 'Live de lançamento'], ['Google', 'Black Friday 2026', 'Anúncio de pesquisa'],
  ['Indicação', null, null], ['Feira', null, 'Feira da Construção Maringá'], [null, null, null],
];

async function limpar() {
  await u.sql(`UPDATE ${u.T('publico', 'cad_clie')} SET MIDIA_CRM_ID = 0, CAMPANHA_CRM_ID = 0, EVENTO_CRM_ID = 0`);
  await u.sql(`DELETE FROM ${u.T('principal', 'crm_eventos')}`);
  await u.sql(`DELETE FROM ${u.T('principal', 'crm_campanhas')}`);
  await u.sql(`DELETE FROM ${u.T('principal', 'crm_midias')}`);
}

async function gerar(ctx) {
  const T = u.T;
  const [existentes] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'crm_midias')}`);
  if (existentes.qtd > 0) {
    const aviso = 'CRM (mídias, campanhas e eventos): já existem no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const midias = {};
  for (const descricao of MIDIAS) {
    midias[descricao] = (await u.sql(`INSERT INTO ${T('principal', 'crm_midias')} SET descricao = ?, data_cadastro = NOW(), ativo = 1`, [descricao])).insertId;
  }
  const campanhas = {};
  for (const [descricao, inicio, fim] of CAMPANHAS) {
    campanhas[descricao] = (await u.sql(`INSERT INTO ${T('principal', 'crm_campanhas')} SET descricao = ?, data_inicial = ?, data_final = ?, ativo = 1`, [descricao, inicio, fim])).insertId;
  }
  const eventos = {};
  for (const [descricao, midia, campanha] of EVENTOS) {
    eventos[descricao] = (await u.sql(`INSERT INTO ${T('principal', 'crm_eventos')} SET descricao = ?, id_midia = ?, id_campanha = ?, ativo = 1`,
      [descricao, midias[midia], campanha ? campanhas[campanha] : null])).insertId;
  }

  const clientes = await u.sql(`
    SELECT cl.CODIGO codigo FROM ${T('publico', 'cad_clie')} cl
     ORDER BY EXISTS (SELECT 1 FROM ${T('principal', 'cad_orca')} o WHERE o.CLIENTE = cl.CODIGO) DESC, cl.CODIGO`);
  let vinculados = 0;
  for (const [i, { codigo }] of clientes.entries()) {
    const [midia, campanha, evento] = ORIGENS[i % ORIGENS.length];
    if (!midia) continue;
    await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET MIDIA_CRM_ID = ?, CAMPANHA_CRM_ID = ?, EVENTO_CRM_ID = ? WHERE CODIGO = ?`,
      [midias[midia], campanha ? campanhas[campanha] : 0, evento ? eventos[evento] : 0, codigo]);
    vinculados++;
  }
  if (ctx && ctx.contagem) ctx.contagem['CRM: mídias, campanhas e eventos'] = `${MIDIAS.length}/${CAMPANHAS.length}/${EVENTOS.length} (${vinculados} clientes vinculados)`;
  return vinculados;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    const qtd = await gerar();
    console.log(`CRM: ${qtd} clientes vinculados`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
