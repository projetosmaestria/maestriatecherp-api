const Op = require('sequelize').Op;
const PlanoFinanc = require('../../models/financeiro/plano_financeiro');
const PlanoContabil = require('../../models/contabil/plano_contabil');
const PlanoContabilRec = require('../../models/contabil/plano_contabil_receita');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');

// Permissões (Parâmetros > Colaboradores > Permissões de Acesso > Aba Financeiro > Cadastros > 064 - Plano financeiro).
// O grupo não tem "Excluir": o código do plano fica gravado em contas a pagar/receber, movimentos, fornecedores etc.,
// então o plano é inativado (Alterar), nunca excluído.
const PERMISSAO_NOVO = '064.02';
const PERMISSAO_ALTERAR = '064.03';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 064 - Plano financeiro';

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} planos financeiros.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'plano_financeiro',
	entidade: 'Plano financeiro',
	rotulos: {
		cod_contabil: 'Código', nome: 'Descrição', tipo: 'Tipo (titular/operacional)', tipo_conta: 'Tipo de conta',
		receita_despesa: 'Receita/despesa', plano_contas: 'Plano de contas', total_result: 'Totaliza no relatório de previsão',
		cod_relacional: 'Código relacional', ativo: 'Situação',
	},
	ignorar: ['superior', 'id_codigo_contabil', 'receita_id'],
};
const paraLog = (p) => (p ? { ...(typeof p.get === 'function' ? p.get({ plain: true }) : p) } : p);

// Campos aceitos na ordenação (as telas antigas e os modais de busca usam estes nomes)
const ORDENACOES = ['codigo', 'cod_contabil', 'nome', 'ativo', 'tipo', 'tipo_conta', 'data_cadastro'];
const FORMATO_CODIGO = /^\d+(\.\d+)*$/;
const VALORES = {
	tipo: ['O', 'T'],
	tipo_conta: ['A', 'P', 'R'],
	receita_despesa: ['', 'R', 'D'],
	plano_contas: ['P', 'A'],
	ativo: ['S', 'N'],
	total_result: ['S', 'N'],
};
const NOMES_CAMPO = {
	tipo: 'Tipo (titular/operacional)', tipo_conta: 'Tipo de conta', receita_despesa: 'Receita/despesa',
	plano_contas: 'Plano de contas', ativo: 'Situação', total_result: 'Totaliza no relatório de previsão',
};

function hoje() {
	return new Date().toISOString().split('T')[0];
}

// Código do plano superior: o código sem o último segmento (01.01.001 -> 01.01)
function codigoPai(codContabil) {
	const partes = String(codContabil).split('.');
	return partes.length > 1 ? partes.slice(0, -1).join('.') : '';
}

// Valida e normaliza o corpo. O código contábil só entra na inclusão: ele define a posição na árvore
// e é renumerado pelo utilitário próprio do SAX (083 - Renumerar plano financeiro).
async function montarDados(body, criando, atual = null) {
	const dados = {};
	const problemas = [];

	if (criando) {
		const cod = String(body.cod_contabil || '').trim();
		if (!cod) problemas.push('Informe o código do plano');
		else if (!FORMATO_CODIGO.test(cod) || cod.length > 50) problemas.push('Código do plano deve ter só números separados por ponto (ex.: 01.01.001)');
		else if (await PlanoFinanc.findOne({ where: { cod_contabil: cod } })) problemas.push(`Já existe um plano com o código ${cod}`);
		else if (codigoPai(cod) && !(await PlanoFinanc.findOne({ where: { cod_contabil: codigoPai(cod) } }))) {
			problemas.push(`O plano superior ${codigoPai(cod)} não existe; cadastre-o antes`);
		}
		dados.cod_contabil = cod;
		dados.superior = cod ? cod.split('.').length - 1 : 0;
	}

	if (criando || body.nome !== undefined) {
		const nome = String(body.nome || '').trim().replace(/\s+/g, ' ');
		if (!nome) problemas.push('Informe a descrição do plano');
		else if (nome.length > 50) problemas.push('Descrição do plano deve ter no máximo 50 caracteres');
		dados.nome = nome;
	}

	for (const [campo, permitidos] of Object.entries(VALORES)) {
		if (body[campo] === undefined) continue;
		const valor = body[campo] === null ? '' : String(body[campo]);
		if (!permitidos.includes(valor)) problemas.push(`${NOMES_CAMPO[campo]} inválido`);
		dados[campo] = valor;
	}

	if (body.cod_relacional !== undefined) {
		const relacional = String(body.cod_relacional || '').trim();
		if (relacional.length > 20) problemas.push('Código relacional deve ter no máximo 20 caracteres');
		dados.cod_relacional = relacional || '0';
	}

	// Parâmetro do sistema VALIDAR_CODIGO_RELACIONAL_FINANCEIRO: plano operacional exige o código relacional (como o desktop)
	const tipoFinal = dados.tipo !== undefined ? dados.tipo : atual && atual.tipo;
	const relacionalFinal = dados.cod_relacional !== undefined ? dados.cod_relacional : atual && atual.cod_relacional;
	if (tipoFinal === 'O' && (!relacionalFinal || String(relacionalFinal).trim() === '0') && (criando || body.cod_relacional !== undefined || body.tipo !== undefined)) {
		const [p] = await PlanoFinanc.sequelize.query(`SELECT VALIDAR_CODIGO_RELACIONAL_FINANCEIRO v FROM ${require('../../utils/banco_empresa').prefixo()}_principal.parametros LIMIT 1`, { type: require('sequelize').QueryTypes.SELECT });
		if (p && String(p.v).toUpperCase() === 'S') problemas.push('Favor informar o código relacional (obrigatório nos planos operacionais pelo parâmetro do sistema)');
	}

	return { dados, problemas };
}

module.exports.index = async function (req, res) {
	try {
		const offset = req.query.offset !== undefined ? parseInt(req.query.offset) || 0 : 0;
		const limit = req.query.limit !== undefined ? parseInt(req.query.limit) : 100;

		let campo = 'codigo';
		let ordem = 'desc';
		if (req.query.ordem) {
			const reqOrdem = JSON.parse(req.query.ordem);
			if (reqOrdem[0] && ORDENACOES.includes(reqOrdem[0].campo)) campo = reqOrdem[0].campo;
			if (reqOrdem[0] && ['asc', 'desc'].includes(String(reqOrdem[0].ordem).toLowerCase())) ordem = reqOrdem[0].ordem;
		}

		const where = [];
		if (req.query.texto) {
			const texto = String(req.query.texto).trim();
			where.push({ [Op.or]: {
				codigo: { [Op.like]: `%${helper.verificarDecodificarPk(texto)}%` },
				cod_contabil: { [Op.like]: `${texto}%` },
				nome: { [Op.like]: `%${texto}%` },
			} });
		}
		if (req.query.data_inicial) where.push({ data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } });
		if (req.query.data_final) where.push({ data_cadastro: { [Op.lte]: `${req.query.data_final}` } });
		for (const campoFiltro of ['ativo', 'tipo', 'tipo_conta', 'plano_contas']) {
			if (req.query[campoFiltro] && VALORES[campoFiltro].includes(req.query[campoFiltro])) where.push({ [campoFiltro]: req.query[campoFiltro] });
		}

		const opcoes = { where, order: [[campo, ordem]] };
		if (limit !== -1) Object.assign(opcoes, { offset, limit });

		const planos = await PlanoFinanc.findAll(opcoes);
		const total = await PlanoFinanc.count({ where });
		res.json({ total, data: planos });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

module.exports.read = async function (req, res) {
	const plano = await PlanoFinanc.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, include: [{ model: PlanoContabil }, { model: PlanoContabilRec, as: 'plano_contabil_receita' }] });
	if (!plano) return res.status(404).json({ message: `Plano financeiro ${req.params.id} não encontrado.` });
	res.json(plano);
};

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (064.02)');

	const { dados, problemas } = await montarDados(req.body || {}, true);
	if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

	try {
		dados.ativo = dados.ativo || 'S';
		dados.tipo = dados.tipo || 'O';
		dados.tipo_conta = dados.tipo_conta || 'A';
		dados.plano_contas = dados.plano_contas || 'P';
		dados.total_result = dados.total_result || 'S';
		dados.receita_despesa = dados.receita_despesa || '';
		dados.data_cadastro = hoje();
		const plano = await PlanoFinanc.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: plano.get('codigo'), acao: 'I', depois: paraLog(plano), descricao: `${plano.cod_contabil} ${plano.nome}` });
		res.json(plano);
	} catch (erro) {
		if (erro && erro.name === 'SequelizeUniqueConstraintError') {
			return res.status(422).json({ message: `Já existe um plano com o código ${dados.cod_contabil}` });
		}
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (064.03)');

	try {
		const plano = await PlanoFinanc.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
		if (!plano) return res.status(404).json({ message: `Plano financeiro ${req.params.id} não encontrado.` });

		const { dados, problemas } = await montarDados(req.body || {}, false, plano.toJSON());
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = paraLog(plano);
		await plano.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: plano.get('codigo'), acao: 'A', antes, depois: paraLog(plano), descricao: `${plano.cod_contabil} ${plano.nome}` });
		res.json(plano);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};
