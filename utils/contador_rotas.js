const rotasIntegracao = require('./token_api_rotas');

/*
 * O que o contador (cad_vend.TIPO_ACESSO = 'CONTADOR', services/geral/acesso_contador.js) pode chamar na API. Ele é
 * alguém de fora da empresa e várias consultas da API não conferem permissão (servem às buscas das telas): por isso a
 * lista diz o que é liberado, e tudo o que não está nela responde 403.
 *
 *   LIVRE        segue para o controller, que confere a permissão dele quando a rota tem uma;
 *   'NNN.NN'     (ou lista: basta uma) exigida aqui, além da conferência do controller;
 *   NEGADA       nunca, mesmo com a permissão.
 *
 * Fora daqui valem as rotas da lista de origem dos tokens de integração (ROTAS de utils/token_api_rotas.js, sem as de
 * token_api_rotas_telas.js, que são só das integrações) que têm permissão: é por elas que a
 * empresa libera algo a mais (ex.: 115.01 para consultar o contas a pagar).
 * Tela nova do contador: acrescente a rota aqui, com a permissão da tela.
 */

const LIVRE = true;
const NEGADA = false;

const consulta = (codigo) => ({ GET: codigo });
/** Consulta com a permissão indicada; as gravações, com `gravar` (padrão: a conferência do próprio controller). */
const tela = (codigo, gravar = LIVRE) => ({ GET: codigo, POST: gravar, PUT: gravar, DELETE: gravar });
const crud = (c) => ({ GET: `${c}.01`, POST: `${c}.02`, PUT: `${c}.03`, DELETE: `${c}.04` });

const BLOQUEADA = { GET: NEGADA, POST: NEGADA, PUT: NEGADA, DELETE: NEGADA };

/** [caminho, métodos]. O caminho vale para ele e para tudo abaixo; com '$' no fim, só para ele; ':id' = um código. */
const ROTAS = [
	// Sessão e recursos comuns das telas
	['/auth$', consulta(LIVRE)], // as permissões dele mesmo: o login do SAX Web e do aplicativo consulta antes de abrir a sessão
	['/auth/acesso$', consulta(LIVRE)],
	['/auth/registro_acesso$', { POST: LIVRE }],
	['/notificacao', tela(LIVRE)],
	['/novidade/pendentes$', consulta(LIVRE)],
	['/novidade/vistas$', { POST: LIVRE }],
	['/novidade/:id/imagem', consulta(LIVRE)],
	['/preferencias_usuario$', { GET: LIVRE, PUT: LIVRE }],
	['/filtro_salvo', tela(LIVRE)],
	['/grid_preferencia', tela(LIVRE)],
	['/log_alteracao', consulta('065.01')],
	['/projuris/ativa$', consulta(LIVRE)],
	['/integracoes/ativas$', consulta(LIVRE)],

	// Tabelas auxiliares dos formulários e dos filtros (só consulta)
	['/empresa$', consulta(LIVRE)],
	['/empresa/lista$', consulta(LIVRE)],
	['/empresa/:id$', consulta(LIVRE)],
	['/empresa/:id/logo$', consulta(LIVRE)],
	['/empresa/:id/aliquota_simples$', consulta(LIVRE)],
	['/empresa', BLOQUEADA], // integrações, parâmetros e certificado: nunca
	['/class_fiscal', { ...crud('087'), GET: LIVRE }],
	['/camex', consulta(LIVRE)],
	['/tabela_cest', consulta(LIVRE)],
	['/marca', consulta(LIVRE)],
	['/grupo', consulta(LIVRE)],
	['/subgrupo', consulta(LIVRE)],
	['/grupo_servico', consulta(LIVRE)],
	['/unidade_medida', consulta(LIVRE)],
	['/localidade', consulta(LIVRE)],
	['/centro_custo', consulta(LIVRE)],
	['/plano_financeiro', consulta(LIVRE)],
	['/transacoes', { ...crud('035'), GET: LIVRE }],
	['/serie', tela(LIVRE)],
	['/colaborador', BLOQUEADA],
	['/faturamentos', consulta('033.01')],

	// Regras de tributação
	['/regra_icms', crud('034')],
	['/regra_cfop', crud('036')],
	['/regra_ipi', crud('357')],
	['/regra_cofins', crud('355')],
	['/regra_ibscbs', crud('716')],
	['/regra_fcp', crud('391')],
	['/regra_iss', crud('1020')],
	['/regra_contribprev', crud('378')],
	['/regra_icms_cte', crud('712')],
	['/regra_pis_cofins_cte', crud('713')],
	['/regra_imposto', { GET: LIVRE, POST: LIVRE }], // simulação e alterações programadas: o controller confere a permissão da regra

	// XML em lote: baixar sim; enviar e-mail aos clientes da empresa, não
	['/exportacao_lote', tela('368.01', '368.01')],
	['/pacote_xml', tela('368.01', '368.01')],
	['/exportacao_lote/email', { POST: NEGADA }],

	// Tela inicial do Contábil: cada bloco confere a permissão da tela de origem
	['/contabil_area_contador$', consulta(LIVRE)],
	['/contabil_conferencia_mes', consulta(LIVRE)], // também por item
	['/contabil_fechamento_fiscal', { GET: '1074.01', POST: LIVRE }], // fechar e reabrir: cada um com a sua, no controller

	// Guias e impostos: enviar e consultar; a conta a pagar é só da empresa
	['/contador_guia', tela('1076.01')],
	['/contador_guia/:id/conta_pagar', BLOQUEADA],
	// Pendências: os dois lados abrem e respondem; só quem pediu conclui, reabre, cancela ou exclui (no serviço)
	['/contador_pendencia', tela('1077.01')],
	// Documentos: só quem enviou altera ou exclui; os de folha pedem a 1077.06 (no serviço)
	['/contador_documento', tela('1077.01')],

	// Contabilidade. Onde o desktop usa uma permissão só para consultar e gravar (163.01, 172.01), o contador grava com a
	// 164.02 (Lançamentos, Novo)
	['/competencia', tela(LIVRE, '164.02')],
	['/plano_contabil', tela(LIVRE)],
	['/plano_contabil_receita', consulta(LIVRE)],
	['/contabil_historico', tela(['172.01', '164.01'], '164.02')],
	['/contabil_lote', tela('164.01')],
	['/contabil_lancamento', tela('164.01')],
	['/contabil_razao', consulta('166.01')],
	['/contabil_diario', consulta('165.01')],
	['/contabil_balancete', consulta('167.01')],
	['/contabil_balanco', consulta('167.04')],
	['/contabil_dre', tela(['167.05', '167.06'], '167.06')],
	['/contabil_resumo_balancete', tela(['167.02', '167.03'])],
	['/contabil_demonstrativo_anual', tela(['169.02', '169.03'])],
	['/contabil_previsto_realizado', consulta('169.02')],
	['/contabil_publicidade', tela('169.02')],
	['/contabil_taxa_inadimplencia', consulta('169.02')],
	['/contabil_condominio_publicidade', consulta('169.02')],
	['/contabil_cordilheira', tela('1070.01')],

	// Escrita fiscal, inventário e apurações
	['/contabil_livro_fiscal', consulta(['067.01', '069.01', '097.01'])],
	['/contabil_faturamento_detalhado', consulta('021.01')],
	['/contabil_apuracao_icms', consulta('313.01')],
	['/contabil_apuracao_ncm', consulta('1050.01')],
	['/contabil_apuracao_pis_cofins', consulta('1051.01')],
	['/contabil_espelho_fiscal', tela('382.01')],
	['/contabil_inventario', tela(['096.01', '096.05'])],
	['/contabil_correcao_inventario', tela('096.01')],
	['/contabil_posicao_inventario', consulta('096.05')],
	['/contabil_movimento_inventario', consulta('096.05')],

	// SPED. A 383.01 abre a tela e gera no SAX; para o contador ela só consulta e baixa: gerar, validar e gravar pedem a
	// 383.03 (Marcar como transmitida)
	['/contabil_sped_fiscal', tela('383.01', '383.03')],
	['/contabil_sped_contribuicoes', tela('383.01', '383.03')],
	['/contabil_sped_estoque_abertura', tela('383.01', '383.03')],
	['/contabil_sped_creditos', tela('692.01')],
	['/contabil_sped_beneficio', tela('692.01')],
	['/contabil_ciap', tela('398.01')],
	['/contabil_estoque_sped', tela('1067.01')],
	['/contabil_ressarcimento_st', tela('1066.01')],
	['/contabil_icms_rs', tela('1068.01')],

	// CBS e IBS
	['/painel_cbs/licenca$', consulta(LIVRE)],
	['/painel_cbs', tela('1064.01')],
	['/credito_ibscbs', tela('1052.01')],
	['/debito_cbs', tela('1060.01')],
	['/pagamento_cbs', tela('1063.01')],
	['/darf_cbs', tela(['1060.01', '1063.01', '1064.01'])],
];

const compilar = ([caminho, metodos]) => {
	const exato = caminho.endsWith('$');
	const base = exato ? caminho.slice(0, -1) : caminho;
	return { caminho, metodos, tamanho: base.replace(/:id/g, '').length, regex: new RegExp(`^${base.replace(/:id/g, '[^/]+')}${exato ? '$' : '(?:/|$)'}`) };
};
// Mais longos primeiro: /exportacao_lote/email antes de /exportacao_lote
const ORDENADAS = ROTAS.map(compilar).sort((a, b) => b.tamanho - a.tamanho);

const METODO = { HEAD: 'GET', PATCH: 'PUT' };
const NAO = Object.freeze({ permitido: false, codigos: [] });

/** Caminho como o Express o entende: sem a query, decodificado, em minúsculas e sem barras repetidas ou no fim. */
function normalizar(caminho) {
	let p = String(caminho || '').split('?')[0];
	try { p = decodeURIComponent(p); } catch (e) { return null; }
	if (/[\\\0]|(^|\/)\.\.?(\/|$)/.test(p)) return null;
	return p.toLowerCase().replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
}

/** { permitido, codigos }: codigos = permissões aceitas (basta uma); vazio = só a conferência do controller. */
function permissaoDaRota(metodo, caminho) {
	const m = METODO[String(metodo).toUpperCase()] || String(metodo).toUpperCase();
	const p = normalizar(caminho);
	if (!p) return NAO;
	const rota = ORDENADAS.find((r) => r.regex.test(p));
	if (rota) {
		const valor = rota.metodos[m];
		if (valor === undefined || valor === NEGADA) return NAO;
		return { permitido: true, codigos: valor === LIVRE ? [] : [].concat(valor) };
	}
	// Só as da lista de integração que têm permissão (as livres de lá não valem aqui)
	const extra = rotasIntegracao.permissaoDeOrigem(m, p);
	return extra.permitido && extra.codigo ? { permitido: true, codigos: [extra.codigo] } : NAO;
}

module.exports = { ROTAS, permissaoDaRota };
