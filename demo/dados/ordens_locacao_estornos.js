// Imobiliária > Ordens de faturamento > Aluguéis: uma ordem faturada para os estornos e ajustes (Mais ações), criada e
// faturada pela própria API demo (como a tela faz): "Demo Estornos - aluguéis MM/AAAA", das parcelas do mês seguinte das
// lojas "Loja Demo 50x" (locações 80 a 84; a 80 com dois imóveis e dois proprietários), com os títulos em aberto.
// Reexecutável: a ordem anterior com o mesmo prefixo é estornada e excluída antes. Precisa da API demo no ar.
const u = require('./util');

const PREFIXO = 'Demo Estornos';

async function gerar(ctx) {
  const T = u.T;
  await u.prepararApi();
  const antigas = await u.sql(`SELECT ID_ORDEM id, SITUACAO s FROM ${T('principal', 'ordens_locacao_parcelas')} WHERE DESCRICAO LIKE ?`, [`${PREFIXO}%`]);
  for (const o of antigas) {
    if (o.s === 'F') await u.api('POST', `/ordem_locacao/${o.id}/estornar`, {}, { tolerar: true });
    await u.api('DELETE', `/ordem_locacao/${o.id}`, undefined, { tolerar: true });
  }
  const base = new Date(u.dia(0) + 'T12:00:00');
  const ano = base.getMonth() === 11 ? base.getFullYear() + 1 : base.getFullYear();
  const mes = (base.getMonth() + 1) % 12 + 1;
  const mm = String(mes).padStart(2, '0');
  const ini = `${ano}-${mm}-01`;
  const fim = `${ano}-${mm}-${String(new Date(ano, mes, 0).getDate()).padStart(2, '0')}`;
  const filtro = { filial: 1, vencimento_inicial: ini, vencimento_final: fim, considerar_parcelas: 'S', considerar_extras: 'N', considerar_faturloja: 'N', decimo_terceiro: 'N', tipo_recebimento_filtro: 0, locacoes: [] };
  const disp = await u.api('POST', '/ordem_locacao/filtrar', filtro);
  const parcelas = ((disp && disp.parcelas) || []).filter((p) => [80, 81, 82, 83, 84].includes(Number(p.locacao))).map((p) => p.id);
  if (!parcelas.length) { ctx.avisos.push(`Ordens de aluguel (estornos): nenhuma parcela das lojas demo vence em ${mm}/${ano}.`); return; }
  const [tipo] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL = 1 AND COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} ORDER BY CODIGO LIMIT 1`);
  const criada = await u.api('POST', '/ordem_locacao', {
    ...filtro, descricao: `${PREFIXO} - aluguéis ${mm}/${ano}`, data_refer_fatur: ini, tipo_recebimento: tipo ? tipo.CODIGO : 0,
    plano_financeiro: plano ? plano.CODIGO : 0, data_vencimento_extras: '', itens: { parcelas, decimos: [], extras: [], faturloja: [] },
  });
  const id = u.idDe(criada, 'id', 'codigo');
  await u.api('POST', `/ordem_locacao/${id}/faturar`, { definitivo: true });
  ctx.contagem['Ordens de aluguel (estornos): ordem faturada com parcelas'] = parcelas.length;
}

module.exports = { gerar };
