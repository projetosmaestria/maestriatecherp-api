const helper = require('../../utils/helper.util');
const alteracoes = require('../../services/geral/regra_alteracao');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const regras = require('../../services/geral/regra_fcp');
const t = require('../../services/geral/regra_fcp_tabelas');
const filtrosRegra = require('./regra_fcp_filtros');

/*
 * Tributações > Regras de FCP: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/regra_fcp.js.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Legislações > Federais > 391 - Regras de tributação do Fundo de Combate a Pobreza
const PERMISSAO = {
	consultar: { codigo: '391.01', funcao: 'Consultar (391.01)', acao: 'consultar' },
	novo: { codigo: '391.02', funcao: 'Nova (391.02)', acao: 'cadastrar' },
	alterar: { codigo: '391.03', funcao: 'Alterar (391.03)', acao: 'alterar' },
	excluir: { codigo: '391.04', funcao: 'Excluir (391.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Federais &gt; 391 - Regras de tributação do Fundo de Combate a Pobreza';

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'regras_fcp', entidade: 'Regra de FCP', rotulos: {
	descricao: 'Descrição', tipo_trans: 'Tipo de transação', uf_dest: 'UF do destinatário', contribuinte: 'Contribuinte', consumidor_final: 'Consumidor final',
	atividade_empresa: 'Tipo de empresa', aplic_prod: 'Aplicação nos produtos', subaplic_prod: 'Tipo de aplicação', grupo: 'Grupo', subgrupo: 'Subgrupo',
	marca: 'Marca', class_fiscal: 'Classificação fiscal', tipos_produto: 'Tipos de produto', itens: 'Itens da aplicação', aliquota: 'Alíquota do FCP',
	base_aliquota: 'Base da alíquota', somar_total_nota: 'Somar no total da nota',
} };
const APLICACAO_CURTA = { G: 'Geral', C: 'Condicional', E: 'Específica' };
const indiferente = (valor) => (valor === '*' ? '(Indiferente)' : valor);

/** Campos que vão para o log: códigos viram nomes e listas viram texto, para a comparação antes/depois ficar legível. */
const paraLog = ({ codigo, data_regra, tipo_prod, grupo_nome, subgrupo_nome, marca_nome, class_fiscal_nome, itens, tipos_produto, ...campos }) => ({
	...campos,
	tipo_trans: t.TRANSACOES[campos.tipo_trans] || campos.tipo_trans,
	uf_dest: indiferente(campos.uf_dest),
	contribuinte: t.SIM_NAO[campos.contribuinte] || campos.contribuinte,
	consumidor_final: t.SIM_NAO[campos.consumidor_final] || campos.consumidor_final,
	atividade_empresa: t.ATIVIDADES[campos.atividade_empresa] || campos.atividade_empresa,
	aplic_prod: APLICACAO_CURTA[campos.aplic_prod] || campos.aplic_prod,
	subaplic_prod: campos.aplic_prod === 'E' ? t.TIPOS_ITEM[campos.subaplic_prod] || campos.subaplic_prod : '',
	aliquota: `${String(campos.aliquota).replace('.', ',')}%`,
	base_aliquota: t.BASES[campos.base_aliquota] || campos.base_aliquota,
	somar_total_nota: campos.somar_total_nota === 'S' ? 'Sim' : 'Não',
	grupo: campos.grupo ? `${campos.grupo} - ${grupo_nome}` : '',
	subgrupo: campos.subgrupo ? `${campos.subgrupo} - ${subgrupo_nome}` : '',
	marca: campos.marca ? `${campos.marca} - ${marca_nome}` : '',
	class_fiscal: campos.class_fiscal ? `${campos.class_fiscal} - ${class_fiscal_nome}` : '',
	tipos_produto: campos.aplic_prod === 'C' ? (tipos_produto || []).map((i) => t.TIPOS_PRODUTO[i]).join('; ') : '',
	itens: (itens || []).map((i) => `${i.codigo} - ${i.nome}`).join('; '),
});

const codigoDe = (id) => Number(helper.verificarDecodificarPk(String(id).trim())) || 0;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} regras de FCP.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		return res.status(erro.status).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Regras de FCP: erro ao ${contexto}:`, erro);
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

/** GET /regra_fcp — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = consulta('carregar as regras de FCP', async (req) => regras.listar(req.query, { permitido: await filtrosRegra.permitido(req) }));

/** GET /regra_fcp/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosRegra.catalogo(req, res);

module.exports.opcoes = consulta('carregar as opções da regra de FCP', () => regras.opcoes());
module.exports.produtos = consulta('buscar os produtos', (req) => regras.buscarProdutos(req.query));
module.exports.grupos = consulta('buscar os grupos de produtos', (req) => regras.buscarGrupos(req.query));
module.exports.subgrupos = consulta('buscar os subgrupos', (req) => regras.buscarSubgrupos(req.query));
module.exports.marcas = consulta('buscar as marcas', (req) => regras.buscarMarcas(req.query));
module.exports.classificacoes = consulta('buscar as classificações fiscais', (req) => regras.buscarClassificacoes(req.query));

module.exports.read = consulta('carregar a regra de FCP', (req) => regras.ler(codigoDe(req.params.id)));

/** Simulação exigida do contador, vigência, aprovação, log e aviso: services/geral/regra_alteracao. 202 = ficou para depois. */
async function gravar(req, res, codigo) {
	const acao = codigo === null ? 'novo' : 'alterar';
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO[acao])) return;
		if (codigo === 0) return res.status(404).json({ message: 'Regra de FCP não encontrada.' });
		const r = await alteracoes.gravar(req, 'FCP', codigo || 0, req.body || {});
		if (r.situacao !== 'APLICADA') return res.status(202).json(r);
		res.status(codigo ? 200 : 201).json({ ...await regras.ler(r.codigo), situacao: r.situacao, message: r.message });
	} catch (erro) {
		responderErro(res, erro, `${codigo ? 'alterar' : 'cadastrar'} a regra de FCP`);
	}
}
module.exports.create = (req, res) => gravar(req, res, null);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

/** DELETE /regra_fcp/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await alteracoes.excluir(req, 'FCP', String(req.params.id).split(',').map(codigoDe), () => regras.excluir(req.params.id));
		res.json({ message: excluidas.length === 1 ? `Regra de FCP ${excluidas[0].descricao} excluída.` : `${excluidas.length} regras de FCP excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) regra(s) de FCP');
	}
};

module.exports.PERMISSAO = PERMISSAO;
module.exports.paraLog = paraLog;
module.exports.LOG = LOG;
