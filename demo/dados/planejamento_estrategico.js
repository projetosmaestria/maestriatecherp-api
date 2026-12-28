// BI > Planejamento estratégico (painel e Metas e indicadores): a empresa 1 com o tipo de sistema "Indústria", metas do
// ano para os indicadores que já têm cálculo (uma parte na meta, uma em atenção e uma fora da meta, e um indicador sem
// meta), responsáveis, um indicador que a empresa não acompanha e dois pesos de influência diferentes do modelo.
// Tudo pela API (parâmetros da empresa e /bi/planejamento), para o histórico ter alterações reais. As metas saem dos
// valores que o próprio painel calcula com os dados fictícios das outras etapas, por isso esta etapa roda depois delas.
// O histórico de 12 meses do painel é a foto diária: ao abrir o painel, a API calcula e grava os meses fechados que
// ainda não têm foto. A empresa 2 fica sem tipo de sistema (a tela mostra o aviso com o caminho do parâmetro).
// Sozinho: DEMO_API=http://localhost:3030 node demo/dados/planejamento_estrategico.js [--limpar]
const u = require('./util');

const FILIAL = 1;
const PERFIL = 'INDUSTRIA';
// Atingimento desejado (%) de cada indicador com cálculo, na ordem do modelo: a partir de 100 na meta, de 90 atenção
const ALVOS = [97, 105, 102, 111, 93, 100, 108, 87];
// Indicador com cálculo que fica sem meta (situação "Sem meta" no painel)
const SEM_META = ['desconto_medio'];
// Indicador que a empresa não acompanha (some do painel e continua na tela de metas, desmarcado)
const DESMARCADO = 'pesquisas_enviadas_apos_entrega';
// Responsável (código do colaborador do gerador) de cada indicador
const RESPONSAVEIS = {
  receita_liquida: 1, geracao_caixa_operacional: 4, entrada_pedidos: 2, cobertura_estoque: 5, inadimplencia_30_dias: 4,
  aderencia_plano_producao: 3, refugo_retrabalho: 3, acuracidade_estoque: 5, conversao_orcamentos: 2, pecas_perdidas: 3,
  orcamentos_por_vendedor: 2, cobrancas_no_prazo: 4,
};
// Pesos de influência diferentes do padrão do modelo: [origem, destino, peso]
const PESOS = [['entrada_pedidos', 'receita_liquida', 80], ['desconto_medio', 'margem_contribuicao', 35]];

const arredondar = (v, unidade) => (unidade === 'moeda' ? Math.round(v / 100) * 100 : Math.round(v * 10) / 10);

/** Meta que deixa o valor do mês com o atingimento desejado (maior é melhor: valor ÷ meta; menor é melhor: meta ÷ valor). */
function metaPara(indicador, valor, alvo) {
  if (valor === null || valor === undefined) return null;
  if (!(valor > 0)) {
    // Sem base para a conta (zero ou negativo): uma meta fixa só para os percentuais
    if (indicador.unidade !== 'percentual') return null;
    return indicador.sentido === 'MENOR' ? 2 : 95;
  }
  let meta = arredondar(indicador.sentido === 'MENOR' ? valor * (alvo / 100) : valor / (alvo / 100), indicador.unidade);
  if (indicador.unidade === 'percentual' && indicador.sentido !== 'MENOR') meta = Math.min(meta, 100);
  return meta > 0 ? meta : null;
}

async function limpar() {
  for (const tabela of ['pe_meta', 'pe_indicador', 'pe_influencia']) {
    await u.sql(`DELETE FROM ${u.T('principal', tabela)} WHERE FILIAL = ?`, [FILIAL]);
    await u.sql(`DELETE FROM ${u.T('xlog', 'log_alteracao')} WHERE TABELA = ? AND REGISTRO_ID LIKE ?`, [tabela, `${FILIAL}:%`]).catch(() => {});
  }
}

async function gerar(ctx) {
  const avisar = (texto) => { if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.warn(texto); };
  if (!await u.existeTabela('principal', 'pe_meta')) {
    avisar('Planejamento estratégico: o banco demo está sem as tabelas (rode scripts_banco/script_planejamento_estrategico.sql)');
    return 0;
  }
  const [existentes] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('principal', 'pe_meta')} WHERE FILIAL = ?`, [FILIAL]);
  if (existentes.qtd > 0) {
    avisar('Planejamento estratégico: as metas já existem no banco demo; use --limpar para gerar de novo');
    return 0;
  }

  // Tipo de sistema da empresa (Empresas > Parâmetros da empresa > Regras das telas)
  const parametros = await u.api('GET', `/parametros_sistema/empresa/${FILIAL}`);
  if ((parametros.valores || {}).TIPO_SISTEMA !== PERFIL) await u.api('PUT', `/parametros_sistema/empresa/${FILIAL}`, { TIPO_SISTEMA: PERFIL });

  // O painel do mês atual traz o valor de cada indicador nos últimos 12 meses (e grava a foto dos meses fechados)
  const hoje = u.dia(0);
  const ano = hoje.slice(0, 4);
  const atual = hoje.slice(0, 7);
  const painel = await u.api('GET', `/bi/planejamento/painel?filial=${FILIAL}&competencia=${atual}`);
  const calculados = (painel.indicadores || []).filter((i) => !i.pendente);
  if (!calculados.length) { avisar('Planejamento estratégico: o painel da empresa 1 veio sem indicadores calculados'); return 0; }

  const metas = [];
  calculados.filter((i) => !SEM_META.includes(i.chave)).forEach((indicador, n) => {
    const alvo = ALVOS[n % ALVOS.length];
    const doMes = new Map((indicador.historico || []).map((h) => [h.competencia, h.valor]));
    let ultima = null;
    for (let mes = 1; mes <= 12; mes++) {
      const competencia = `${ano}-${String(mes).padStart(2, '0')}`;
      // Meses fechados com uma variação pequena em volta do alvo; o mês atual, no alvo; os futuros repetem a última meta
      const valor = competencia > atual
        ? ultima
        : metaPara(indicador, doMes.get(competencia), competencia === atual ? alvo : alvo + (((mes * 7 + n * 3) % 9) - 4));
      if (valor === null) continue;
      ultima = valor;
      metas.push({ chave: indicador.chave, competencia, valor });
    }
  });
  if (!metas.length) { avisar('Planejamento estratégico: nenhum indicador com valor para receber meta'); return 0; }

  // Primeiro uma meta e um responsável provisórios, depois os definitivos: o histórico fica com uma alteração real
  const primeira = metas.find((m) => m.competencia === atual) || metas[0];
  await u.api('PUT', '/bi/planejamento/configuracao/metas', { filial: FILIAL, metas: [{ ...primeira, valor: arredondar(primeira.valor * 0.9, 'numero') }] });
  await u.api('PUT', '/bi/planejamento/configuracao/metas', { filial: FILIAL, ano: Number(ano), metas });

  const ativos = new Set((await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'cad_vend')} WHERE ATIVO = 'S'`)).map((l) => Number(l.CODIGO)));
  const doModelo = new Set((painel.indicadores || []).map((i) => i.chave));
  const responsaveis = Object.entries(RESPONSAVEIS).filter(([chave, id]) => doModelo.has(chave) && ativos.has(id));
  if (responsaveis.length) {
    const [chave, id] = responsaveis[0];
    const provisorio = [...ativos].find((c) => c !== id);
    if (provisorio) await u.api('PUT', '/bi/planejamento/configuracao/indicadores', { filial: FILIAL, indicadores: [{ chave, responsavel_id: provisorio }] });
  }
  const indicadores = responsaveis.map(([chave, id]) => ({ chave, responsavel_id: id }));
  const configuracao = await u.api('GET', `/bi/planejamento/configuracao?filial=${FILIAL}&ano=${ano}`);
  if ((configuracao.indicadores || []).some((i) => i.chave === DESMARCADO)) indicadores.push({ chave: DESMARCADO, ativo: 'N' });
  if (indicadores.length) await u.api('PUT', '/bi/planejamento/configuracao/indicadores', { filial: FILIAL, indicadores });

  const ligacoes = new Set((configuracao.indicadores || []).flatMap((i) => i.influencia.map((l) => `${i.chave}>${l.destino}`)));
  const pesos = PESOS.filter(([origem, destino]) => ligacoes.has(`${origem}>${destino}`)).map(([origem, destino, peso]) => ({ origem, destino, peso }));
  if (pesos.length) await u.api('PUT', '/bi/planejamento/configuracao/pesos', { filial: FILIAL, pesos });

  const resumo = `${metas.length} metas de ${ano} em ${new Set(metas.map((m) => m.chave)).size} indicadores, ${responsaveis.length} responsáveis, ${pesos.length} pesos alterados`;
  if (ctx && ctx.contagem) ctx.contagem['BI: planejamento estratégico'] = resumo;
  return resumo;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    if (process.argv.includes('--limpar')) await limpar();
    const resumo = await gerar();
    console.log(`Planejamento estratégico: ${resumo || 'nada gerado'}`);
  })().then(() => u.fechar()).catch((e) => { console.error(e.message || e); process.exit(1); });
}
