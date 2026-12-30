const helper = require('../../utils/helper.util');
const alteracoes = require('../../services/geral/regra_alteracao');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const regras = require('../../services/geral/regra_iss');
const t = require('../../services/geral/regra_iss_tabelas');
const filtrosRegra = require('./regra_iss_filtros');

/*
 * Tributações > Regras de ISS: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/regra_iss.js.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Legislações > Municipais > 1020 - Regras de tributação do ISS
const PERMISSAO = {
	consultar: { codigo: '1020.01', funcao: 'Consultar (1020.01)', acao: 'consultar' },
	novo: { codigo: '1020.02', funcao: 'Novo (1020.02)', acao: 'cadastrar' },
	alterar: { codigo: '1020.03', funcao: 'Alterar (1020.03)', acao: 'alterar' },
	excluir: { codigo: '1020.04', funcao: 'Excluir (1020.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Municipais &gt; 1020 - Regras de tributação do ISS';

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'regras_issqn', entidade: 'Regra de ISS', rotulos: {
	descricao: 'Descrição', tipo_trans: 'Tipo de transação', uf_emit: 'UF do emitente', regime_emit: 'Regime do emitente', sufr_emit: 'Suframa do emitente',
	ativ_emit: 'Atividade do emitente', uf_dest: 'UF do destinatário', consum_final: 'Consumidor final', contrib: 'Contribuinte',
	sufr_dest: 'Suframa do destinatário', ativ_dest: 'Atividade do destinatário', aplic_serv: 'Aplicação nos serviços', subaplic_serv: 'Tipo de aplicação',
	itens: 'Itens da aplicação', aplicacao_cidade: 'Aplicação nas cidades', cidades: 'Cidades', aliq_issqn: 'Alíquota do ISS',
	reter_issqn: 'Reter ISS', resp_retencao_iss: 'Responsável pelo recolhimento', item_lista_servico: 'Item da lista de serviços',
	tributacao_municipio: 'Tributação do município', situacao_iss_londrina: 'Situação do ISS (Londrina)',
} };
const APLICACAO_CURTA = { G: 'Geral', E: 'Específica' };
const CIDADE_CURTA = { GERAL: 'Geral', ESPECIFICA: 'Específica' };
const texto = (mapa, valor) => mapa[valor] || valor;
/** Campos que vão para o log: códigos e listas viram texto para a comparação antes/depois ficar legível. */
const paraLog = ({ codigo, data_regra, item_lista_codigo, item_lista_descricao, tributacao_municipio_id, itens, cidades, ...campos }) => ({
	...campos,
	tipo_trans: texto(t.TRANSACOES, campos.tipo_trans),
	uf_emit: texto(t.SIM_NAO, campos.uf_emit),
	regime_emit: texto(t.REGIMES, campos.regime_emit),
	sufr_emit: texto(t.SIM_NAO, campos.sufr_emit),
	ativ_emit: texto(t.ATIVIDADES, campos.ativ_emit),
	uf_dest: texto(t.SIM_NAO, campos.uf_dest),
	consum_final: texto(t.SIM_NAO, campos.consum_final),
	contrib: texto(t.SIM_NAO, campos.contrib),
	sufr_dest: texto(t.SIM_NAO, campos.sufr_dest),
	ativ_dest: texto(t.ATIVIDADES, campos.ativ_dest),
	aplic_serv: texto(APLICACAO_CURTA, campos.aplic_serv),
	subaplic_serv: campos.aplic_serv === 'E' ? texto(t.TIPOS_ITEM, campos.subaplic_serv) : '',
	aplicacao_cidade: texto(CIDADE_CURTA, campos.aplicacao_cidade),
	aliq_issqn: `${String(campos.aliq_issqn).replace('.', ',')}%`,
	resp_retencao_iss: texto(t.RESPONSAVEIS, campos.resp_retencao_iss),
	situacao_iss_londrina: texto(t.SITUACOES_LONDRINA, campos.situacao_iss_londrina),
	item_lista_servico: campos.item_lista_servico ? `${item_lista_codigo || campos.item_lista_servico} - ${item_lista_descricao || ''}`.trim() : '',
	itens: (itens || []).map((i) => `${i.codigo} - ${i.nome}`).join('; '),
	cidades: (cidades || []).map((c) => `${c.codigo_ibge} - ${c.nome}/${c.uf}${c.codigo_servico_municipio ? ` serv. ${c.codigo_servico_municipio}` : ''}${c.codigo_beneficio_municipio ? ` benef. ${c.codigo_beneficio_municipio}` : ''}`).join('; '),
});

const codigoDe = (id) => Number(helper.verificarDecodificarPk(String(id).trim())) || 0;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} regras de ISS.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		return res.status(erro.status).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Regras de ISS: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Executa uma consulta simples já com a permissão de consulta e o tratamento de erro. */
const consulta = (contexto, executar) => async (req, res) => {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await executar(req));
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** GET /regra_iss — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = consulta('carregar as regras de ISS', async (req) => regras.listar(req.query, { permitido: await filtrosRegra.permitido(req), req }));

/** GET /regra_iss/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosRegra.catalogo(req, res);

module.exports.opcoes = consulta('carregar as opções da regra de ISS', () => regras.opcoes());
module.exports.listaServicos = consulta('buscar a lista de serviços', (req) => regras.buscarListaServicos(req.query));
module.exports.tributacoes = consulta('buscar as tributações do município', (req) => regras.tributacoes(req.query.item));
module.exports.municipios = consulta('buscar os municípios', (req) => regras.buscarMunicipios(req.query));
module.exports.servicos = consulta('buscar os serviços', (req) => regras.buscarServicos(req.query));
module.exports.grupos = consulta('buscar os grupos de serviços', (req) => regras.buscarGrupos(req.query));
module.exports.filiais = consulta('buscar as filiais', (req) => regras.filiais(req));

module.exports.read = consulta('carregar a regra de ISS', (req) => regras.ler(codigoDe(req.params.id), req));

/** Simulação exigida do contador, vigência, aprovação, log e aviso: services/geral/regra_alteracao. 202 = ficou para depois. */
async function gravar(req, res, codigo) {
	const acao = codigo === null ? 'novo' : 'alterar';
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO[acao])) return;
		if (codigo === 0) return res.status(404).json({ message: 'Regra de ISS não encontrada.' });
		const r = await alteracoes.gravar(req, 'ISS', codigo || 0, req.body || {});
		if (r.situacao !== 'APLICADA') return res.status(202).json(r);
		res.status(codigo ? 200 : 201).json({ ...await regras.ler(r.codigo, req), situacao: r.situacao, message: r.message });
	} catch (erro) {
		responderErro(res, erro, `${codigo ? 'alterar' : 'cadastrar'} a regra de ISS`);
	}
}
module.exports.create = (req, res) => gravar(req, res, null);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

/** DELETE /regra_iss/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await alteracoes.excluir(req, 'ISS', String(req.params.id).split(',').map(codigoDe), (_, opcoes) => regras.excluir(req.params.id, opcoes));
		res.json({ message: excluidas.length === 1 ? `Regra de ISS ${excluidas[0].descricao} excluída.` : `${excluidas.length} regras de ISS excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) regra(s) de ISS');
	}
};

module.exports.PERMISSAO = PERMISSAO;
module.exports.paraLog = paraLog;
module.exports.LOG = LOG;
