const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/geral/regra_icms');

/*
 * Venda e Faturamento > Tributações > Regras de ICMS (TFRM_ConsultaRegraIcms / TCad_RegraICMS do desktop): só a parte
 * HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em services/geral/regra_icms.
 *
 *   GET    /regra_icms               listagem (034.01)
 *   GET    /regra_icms/filtros       catálogo do filtro avançado e as opções da tela
 *   GET    /regra_icms/busca/:lista  itens para as listas (P, C, G, N, L, T, A)
 *   GET    /regra_icms/:id           regra completa (034.01)
 *   POST   /regra_icms               nova (034.02; o desktop não conferia esta permissão)
 *   PUT    /regra_icms/:id           alterar (034.03)
 *   DELETE /regra_icms/:ids          excluir, tudo ou nada (034.04)
 *
 * Empresas (filiais): o usuário vê as regras de todas as empresas e as das empresas liberadas a ele
 * (utils/filiais_usuario.js); a de outra empresa responde 404. O cálculo do imposto não muda.
 */

const PERMISSOES = {
	consultar: ['034.01', 'Consultar', 'consultar as regras de ICMS'],
	nova: ['034.02', 'Nova', 'cadastrar regras de ICMS'],
	alterar: ['034.03', 'Alterar', 'alterar regras de ICMS'],
	excluir: ['034.04', 'Excluir', 'excluir regras de ICMS'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Estaduais &gt; 034 - Regras de tributação do ICMS';
const SEM_TABELA = 'Este banco ainda não tem as tabelas das regras de ICMS. Atualize o SAX desktop e abra a tela de novo.';

const ROTULOS = {
	descricao: 'Descrição', operacao: 'Operação', empresa: 'Empresa', emitente: 'Emitente', destinatario: 'Destinatário', origens: 'Origem da mercadoria',
	destino: 'UFs e cidades', transacoes: 'Transações', produtos: 'Produtos', atividades: 'Atividades (CNAE)', icms: 'ICMS', st: 'ICMS/ST e presumido',
	difal: 'DIFAL', opcoes: 'Opções da base', dados_adicionais: 'Dados adicionais',
};
const LOG = { tabela: 'regras_icms', entidade: 'Regra de ICMS', rotulos: ROTULOS };
const t = servico.tabelas;

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

const tabelaAusente = (e) => /regras_icms|itens_regra_icms|regras_ativ/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Regras de ICMS: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const num = (v, casas = 2) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const itensLog = (itens) => itens.map((x) => `${x.codigo}${x.filial ? `/${x.filial}` : ''} - ${x.nome}`).join(', ').slice(0, 2000);
const simNao = (v) => (v === 'S' ? 'sim' : 'não');

/** Regra como aparece no log: uma linha por parte. */
function paraLog(r) {
	if (!r) return null;
	const tx = r.textos;
	const p = r.produtos;
	let produtos = tx.produtos;
	if (p.tipo === 'E') produtos = `Específica (${t.LISTAS_PRODUTO[p.lista].toLowerCase()}): ${itensLog(p.itens)}`;
	if (p.tipo === 'C') {
		const c = p.condicional;
		const n = c.nomes || {};
		const filtros = [['grupo', 'grupo'], ['subgrupo', 'subgrupo'], ['marca', 'marca'], ['classificacao_fiscal', 'classif. fiscal']]
			.filter(([k]) => c[k]).map(([k, rotulo]) => `${rotulo} ${c[k]}${n[k] ? ` - ${n[k]}` : ''}`);
		produtos = `Condicional: ${filtros.join('; ') || 'todos'}; tipos: ${t.TIPOS_PRODUTO.filter((_, i) => c.tipos[i]).join(', ')}`;
	}
	const i = r.icms;
	const st = r.st;
	return {
		descricao: r.descricao, operacao: tx.operacao, empresa: tx.empresa, emitente: tx.emitente, destinatario: tx.destinatario,
		origens: r.origens.length ? r.origens.join(', ') : 'Todas',
		destino: r.localidades.tipo === 'E' ? `${tx.destino}: ${itensLog(r.localidades.itens)}`.slice(0, 2000) : tx.destino,
		transacoes: r.transacoes.tipo === 'E' ? `Específicas: ${itensLog(r.transacoes.itens)}` : tx.transacoes,
		produtos: produtos.slice(0, 2000),
		atividades: r.atividades.tipo === 'E' ? `Específicas: ${itensLog(r.atividades.itens.map((x) => ({ ...x, nome: `${x.nome} (CTM ${num(x.ctm)}%)` })))}` : tx.atividades,
		icms: `${i.tratamento} - ${t.NOME_TRATAMENTO[i.tratamento] || ''}; alíquota ${i.mensal === 'S' ? 'mensal do Simples' : `${num(i.aliquota)}%`}; incidência ${num(i.incidencia)}%; recolhido ${num(i.recolhido)}%; diferimento ${num(i.diferimento)}%; credita ${simNao(i.creditar)}; desoneração ${simNao(i.desoneracao)}${i.monofasico ? `; monofásico R$ ${num(i.monofasico, 4)}` : ''}${i.justificativa ? `; justificativa: ${i.justificativa}` : ''}`.slice(0, 2000),
		st: `alíquota ${num(st.aliquota)}%; incidência ${num(st.incidencia)}%; MVA ${num(st.mva)}% (${t.APLICACOES_MVA[st.aplicacao_mva].toLowerCase()}); ${t.CALCULOS_ST[st.calculo].toLowerCase()}; ${t.BASES_ST[st.base].toLowerCase()}; IPI na base ${simNao(st.soma_ipi)}; FCP na base ${simNao(st.soma_fcp)}; credita ${simNao(st.creditar)}; presumido ${num(r.presumido.aliquota)}% sobre ${num(r.presumido.incidencia)}%${st.justificativa ? `; justificativa: ${st.justificativa}` : ''}`.slice(0, 2000),
		difal: r.difal.calcular === 'S' ? `pela alíquota ${num(r.difal.aliquota)}%, incidência ${num(r.difal.incidencia)}%, ${t.BASES_DIFAL[r.difal.base].toLowerCase()}` : 'Não calcula pela alíquota da regra',
		opcoes: `subtrai desconto ${simNao(i.subtrai_desconto)}; frete na base ${simNao(i.frete_base)}; importação: PIS ${simNao(i.pis_base)}, COFINS ${simNao(i.cofins_base)}, II ${simNao(i.ii_base)}, cálculo ${simNao(i.calculo_importacao)}, total da NF = base ${simNao(i.total_nf_base)}`,
		dados_adicionais: (r.dados_adicionais || '').slice(0, 2000),
	};
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = servico.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		res.json(await servico.listar(req.query, { extras: pedidas.filter((c) => catalogo[c].sql), filiais: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as regras de ICMS');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const liberadas = await filiais.permitidas(req);
		const [empresas, e] = await Promise.all([servico.opcoesEmpresas(liberadas).catch(() => []), servico.estrutura()]);
		const opcoes = servico.catalogo.opcoesFiltro(empresas);
		const campos = catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({
			campos, atalhos: servico.catalogo.ATALHOS, empresas,
			tela: {
				transacoes: t.TRANSACOES, atividades: t.ATIVIDADES, sim_nao: t.SIM_NAO, ufs: t.UFS, regimes_emitente: t.REGIMES_EMITENTE,
				regimes_destinatario: t.REGIMES_DESTINATARIO, csts: t.CSTS, csosns: t.CSOSNS, sem_conferencia: t.SEM_CONFERENCIA, com_presumido: t.COM_PRESUMIDO,
				aplicacoes_mva: t.APLICACOES_MVA, bases_st: Object.fromEntries(Object.entries(t.BASES_ST).filter(([k]) => !e.basesSt.length || e.basesSt.includes(k))),
				bases_difal: t.BASES_DIFAL, calculos_st: t.CALCULOS_ST, aplicacoes_produto: t.APLICACOES_PRODUTO, listas_produto: t.LISTAS_PRODUTO,
				aplicacoes_local: t.APLICACOES_LOCAL, aplicacoes_transacao: t.APLICACOES_TRANSACAO, aplicacoes_atividade: t.APLICACOES_ATIVIDADE,
				tipos_produto: t.TIPOS_PRODUTO, origens: t.ORIGENS, marcas: t.MARCAS_JUSTIFICATIVA, uma_origem: e.tamanhoOrigem < 2,
			},
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.busca = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await servico.buscar(req.params.lista, req.query, await filiais.permitidas(req)));
	} catch (erro) {
		responderErro(res, erro, 'buscar os itens da lista');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id), null, { filiais: await filiais.permitidas(req) });
		if (!r) return res.status(404).json({ message: 'Regra de ICMS não encontrada.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar a regra de ICMS');
	}
};

async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(codigo, req.body || {}, { filiais: await filiais.permitidas(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.codigo} - ${depois.descricao}` });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Regra ${depois.codigo} - ${depois.descricao} gravada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a regra de ICMS');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidas = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0), { filiais: await filiais.permitidas(req) });
		for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: `${r.codigo} - ${r.descricao}` });
		res.json({ message: `${excluidas.length} regra(s) de ICMS excluída(s).`, excluidas: excluidas.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir as regras de ICMS');
	}
};

module.exports.paraLog = paraLog;
