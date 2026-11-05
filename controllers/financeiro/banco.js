const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const Banco = require('../../models/financeiro/banco');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosBanco = require('./banco_filtros');

// Permissões (Cadastros > Colaboradores > Permissões de Acesso > Aba Financeiro > Cadastros > 114 - Bancos)
const PERMISSAO_NOVO = '114.02';
const PERMISSAO_ALTERAR = '114.03';
const PERMISSAO_EXCLUIR = '114.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 114 - Bancos';

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} bancos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'bancos',
	entidade: 'Banco',
	rotulos: { nome: 'Nome', ativo: 'Situação' },
};
const paraLog = (b) => (b ? { ...(typeof b.get === 'function' ? b.get({ plain: true }) : b) } : b);

// O código do banco fica gravado (sem chave estrangeira) nestas tabelas do SAX; banco usado nelas não é excluído, só inativado.
// Tabelas que não existem na base do cliente são ignoradas.
const P = () => bancoEmpresa.prefixo();
const USOS = () => [
	{ nome: 'contas movimento', tabela: `\`${P()}_financeiro\`.ct_mvto` },
	{ nome: 'fornecedores', tabela: `\`${P()}_publico\`.cad_forn` },
	// Colaboradores costumam ter só os 3 dígitos do COMPE (ex.: "341")
	{ nome: 'vendedores/colaboradores', tabela: `\`${P()}_publico\`.cad_vend`, tresDigitos: true },
	{ nome: 'cheques', tabela: `\`${P()}_financeiro\`.cheques` },
	{ nome: 'cheques temporários', tabela: `\`${P()}_financeiro\`.cheques_temporarios` },
	{ nome: 'entradas de desconto', tabela: `\`${P()}_financeiro\`.ent_desc` },
	{ nome: 'previsão de cheques', tabela: `\`${P()}_principal\`.previsao_ct_cheques` },
	{ nome: 'layouts de extrato', tabela: `\`${P()}_publico\`.cad_extratobanco_tabela` },
	{ nome: 'textos de extrato', tabela: `\`${P()}_publico\`.cad_extratobanco_texto` },
];

const ORDENACOES = { codigo: 'codigo', nome: 'nome', ativo: 'ativo' };
const FORMATO_CODIGO = /^[0-9A-Z]{3}-[0-9X]$/;

function hoje() {
	return new Date().toISOString().split('T')[0];
}

// Valida e normaliza o corpo; o código só é aceito na inclusão (é a chave usada pelo SAX)
async function montarDados(body, criando, codigoAtual = null) {
	const dados = {};
	const problemas = [];

	if (criando) {
		const codigo = String(body.codigo || '').trim().toUpperCase();
		if (!codigo) problemas.push('Informe o código do banco');
		else if (!FORMATO_CODIGO.test(codigo)) problemas.push('Código do banco deve ter o formato 999-9 (código COMPE com dígito, ex.: 001-9)');
		else if (await Banco.findOne({ where: { codigo } })) problemas.push(`Já existe um banco com o código ${codigo}`);
		dados.codigo = codigo;
	}

	if (criando || body.nome !== undefined) {
		const nome = String(body.nome || '').trim().replace(/\s+/g, ' ');
		if (!nome) problemas.push('Informe o nome do banco');
		else if (nome.length > 100) problemas.push('Nome do banco deve ter no máximo 100 caracteres');
		else {
			const where = { nome };
			if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
			const repetido = await Banco.findOne({ where });
			if (repetido) problemas.push(`Já existe um banco com este nome (código ${repetido.codigo})`);
		}
		dados.nome = nome;
	}

	if (body.ativo !== undefined) {
		if (!['S', 'N'].includes(body.ativo)) problemas.push('Situação inválida (use S ou N)');
		dados.ativo = body.ativo;
	}

	return { dados, problemas };
}

async function usosDoBanco(codigo) {
	const usos = [];
	for (const uso of USOS()) {
		try {
			const condicao = uso.tresDigitos ? 'BANCO IN (:codigo, LEFT(:codigo, 3))' : 'BANCO = :codigo';
			const [linha] = await publico.query(`SELECT COUNT(*) qtd FROM ${uso.tabela} WHERE ${condicao}`, { replacements: { codigo }, type: QueryTypes.SELECT });
			if (linha && Number(linha.qtd) > 0) usos.push(`${uso.nome} (${linha.qtd})`);
		} catch (erro) {
			if (!erro || !erro.original || erro.original.code !== 'ER_NO_SUCH_TABLE') throw erro;
		}
	}
	return usos;
}

module.exports.index = async function (req, res) {
	try {
		const offset = req.query.offset !== undefined ? parseInt(req.query.offset) || 0 : 0;
		const limit = req.query.limit !== undefined ? parseInt(req.query.limit) : 100;

		let campo = 'codigo';
		let ordem = 'asc';
		if (req.query.ordem) {
			const reqOrdem = JSON.parse(req.query.ordem);
			if (reqOrdem[0] && ORDENACOES[reqOrdem[0].campo]) campo = ORDENACOES[reqOrdem[0].campo];
			if (reqOrdem[0] && ['asc', 'desc'].includes(String(reqOrdem[0].ordem).toLowerCase())) ordem = reqOrdem[0].ordem;
		}

		const where = [];
		if (req.query.texto) {
			const texto = String(req.query.texto).trim();
			where.push({ [Op.or]: { codigo: { [Op.like]: `%${texto}%` }, nome: { [Op.like]: `%${texto}%` } } });
		}
		// Situação: ativo=S|N; telas antigas enviam situacao=A|I
		let ativo = req.query.ativo;
		if (ativo === undefined && req.query.situacao !== undefined) ativo = { A: 'S', I: 'N' }[req.query.situacao];
		if (ativo === 'S' || ativo === 'N') where.push({ ativo });

		// Contas movimento contadas só nas empresas liberadas ao usuário
		const filialContas = await filiais.condicao(req, 'c.FILIAL');

		// Filtro avançado (JSON, catálogo em ./banco_filtros.js)
		if (req.query.avancado) {
			try {
				const compilado = compilar(req.query.avancado, filtrosBanco.campos(filialContas), { permitido: await filtrosBanco.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => Banco.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		if (req.query.somente_total === '1') return res.json({ total: await Banco.count({ where }) });

		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosBanco.colunas(filialContas);
		const extras = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas).filter((c) => catalogo[c].sql) : [];
		let order = [[campo, ordem], ['codigo', 'asc']];
		if (req.query.ordem) {
			const pedida = JSON.parse(req.query.ordem)[0];
			if (pedida && !ORDENACOES[pedida.campo] && extras.includes(pedida.campo)) {
				order = [[Sequelize.literal(`\`col_${pedida.campo}\``), ordem], ['codigo', 'asc']];
			}
		}

		const opcoes = { where, order };
		if (extras.length) opcoes.attributes = { include: extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]) };
		if (limit !== -1) Object.assign(opcoes, { offset, limit });

		const bancos = await Banco.findAll(opcoes);
		const total = await Banco.count({ where });
		res.json({ total, data: bancos });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** GET /banco/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosBanco.catalogo(req, res);

module.exports.read = async function (req, res) {
	const banco = await Banco.findOne({ where: { codigo: req.params.id } });
	if (!banco) return res.status(404).json({ message: `Banco ${req.params.id} não encontrado.` });
	res.json(banco);
};

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (114.02)');

	const { dados, problemas } = await montarDados(req.body || {}, true);
	if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

	try {
		dados.ativo = dados.ativo || 'S';
		dados.data_cadastro = hoje();
		const banco = await Banco.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: banco.get('codigo'), acao: 'I', depois: paraLog(banco), descricao: banco.nome });
		res.json(banco);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (114.03)');

	try {
		const banco = await Banco.findOne({ where: { codigo: req.params.id } });
		if (!banco) return res.status(404).json({ message: `Banco ${req.params.id} não encontrado.` });

		const { dados, problemas } = await montarDados(req.body || {}, false, banco.codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = paraLog(banco);
		await banco.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: banco.get('codigo'), acao: 'A', antes, depois: paraLog(banco), descricao: banco.nome });
		res.json(banco);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (114.04)');

	const codigos = String(req.params.id).split(',').map((c) => c.trim()).filter(Boolean);
	try {
		// Banco usado em contas, fornecedores, cheques ou extratos não pode ser excluído: o caminho é inativar
		// Tudo ou nada: se algum estiver em uso, nenhum é excluído (bloqueados: "código - nome: onde é usado")
		const emUso = [];
		for (const codigo of codigos) {
			const usos = await usosDoBanco(codigo);
			if (usos.length) {
				const banco = await Banco.findOne({ where: { codigo } });
				emUso.push(`${codigo}${banco ? ' - ' + banco.nome : ''}: ${usos.join(', ')}`);
			}
		}
		if (emUso.length) {
			const nenhum = codigos.length > 1 ? ' Nenhum dos selecionados foi excluído.' : '';
			return res.status(409).json({ message: `Banco em uso não pode ser excluído; inative-o.${nenhum} ${emUso.join('; ')}`, bloqueados: emUso });
		}

		const excluidos = await Banco.findAll({ where: { codigo: { [Op.in]: codigos } } });
		const num = await Banco.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const antes of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: antes.get('codigo'), acao: 'E', antes: paraLog(antes), descricao: antes.nome });
		}
		if (num > 0) return res.json({ message: `Banco(s) ${codigos.join(', ')} excluído(s).` });
		res.status(404).json({ message: `Banco(s) ${codigos.join(', ')} não encontrado(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};
