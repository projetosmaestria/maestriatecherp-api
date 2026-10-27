const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const Marca_Veiculo = require('../../models/geral/marca_veic');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Veículos > 007 - Marcas
const PERMISSAO_NOVO = '007.02';
const PERMISSAO_ALTERAR = '007.03';
const PERMISSAO_EXCLUIR = '007.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Veículos &gt; 007 - Marcas';

const ORDENACOES = { codigo: 'codigo', descricao: 'descricao' };
// Veículos e modelos que usam a marca (sem chave estrangeira: o desktop grava 0 para "sem marca")
const QTD_VEICULOS = Sequelize.literal('(SELECT COUNT(*) FROM cad_veic v WHERE v.MARCA = cad_marc.CODIGO)');
const QTD_MODELOS = Sequelize.literal('(SELECT COUNT(*) FROM cad_mode m WHERE m.MARCA = cad_marc.CODIGO)');

// Auditoria (xlog.log_alteracao)
const LOG = { tabela: 'cad_marc', entidade: 'Marca de veículo', rotulos: { descricao: 'Descrição' }, ignorar: ['qtd_veiculos', 'qtd_modelos'] };

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} marcas de veículos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

// Cópia: no Sequelize 5, get({ plain: true }) devolve o próprio dataValues do registro
const simples = (marca) => ({ ...marca.get({ plain: true }) });

async function montarDados(body, codigoAtual = null) {
	const descricao = String(body.descricao || '').trim().toUpperCase();
	const problemas = [];
	if (!descricao) problemas.push('Informe a descrição');
	else if (descricao.length > 50) problemas.push('A descrição deve ter até 50 caracteres');
	else {
		const where = { descricao };
		if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
		if (await Marca_Veiculo.count({ where })) problemas.push('Já existe uma marca com esta descrição');
	}
	return { dados: { descricao }, problemas };
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [{ descricao: { [Op.like]: `%${texto}%` } }];
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
			where.push({ [Op.or]: busca });
		}

		let order = [['descricao', 'ASC']];
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			if (pedida && ORDENACOES[pedida.campo]) {
				const direcao = String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
				order = [[ORDENACOES[pedida.campo], direcao], ['codigo', 'ASC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const condicao = {
			where: { [Op.and]: where },
			order,
			attributes: { include: [[QTD_VEICULOS, 'qtd_veiculos'], [QTD_MODELOS, 'qtd_modelos']] },
		};
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await Marca_Veiculo.count({ where: condicao.where });
		const marcas = await Marca_Veiculo.findAll(condicao);
		res.json({ total, data: marcas });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const marca = await Marca_Veiculo.findOne({
			where: { codigo: helper.verificarDecodificarPk(req.params.id) },
			attributes: { include: [[QTD_VEICULOS, 'qtd_veiculos'], [QTD_MODELOS, 'qtd_modelos']] },
		});
		if (!marca) return res.status(404).json({ message: 'Marca de veículo não encontrada.' });
		res.json(marca);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (007.02)');

	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const marca = await Marca_Veiculo.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: marca.get('codigo'), acao: 'I', depois: simples(marca), descricao: marca.descricao });
		res.json(marca);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (007.03)');

	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const marca = await Marca_Veiculo.findOne({ where: { codigo } });
		if (!marca) return res.status(404).json({ message: `Marca de veículo ${id} não encontrada.` });

		const { dados, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = simples(marca);
		await marca.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: marca.get('codigo'), acao: 'A', antes, depois: simples(marca), descricao: marca.descricao });
		res.json(marca);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (007.04)');

	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => helper.verificarDecodificarPk(valor));

	try {
		// Marca usada em veículos ou modelos não pode ser excluída
		const emUso = await publico.query(
			`SELECT m.CODIGO codigo,
			        (SELECT COUNT(*) FROM cad_veic v WHERE v.MARCA = m.CODIGO) veiculos,
			        (SELECT COUNT(*) FROM cad_mode o WHERE o.MARCA = m.CODIGO) modelos
			   FROM cad_marc m WHERE m.CODIGO IN (:codigos)
			 HAVING veiculos > 0 OR modelos > 0`,
			{ replacements: { codigos }, type: QueryTypes.SELECT }
		);
		if (emUso.length) {
			return res.status(409).json({
				message: `Marca em uso não pode ser excluída. ${emUso.map((m) => `Marca ${m.codigo}: ${m.veiculos} veículo(s), ${m.modelos} modelo(s)`).join('; ')}`
			});
		}

		const excluidas = await Marca_Veiculo.findAll({ where: { codigo: { [Op.in]: codigos } } });
		const num = await Marca_Veiculo.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const marca of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: marca.get('codigo'), acao: 'E', antes: simples(marca), descricao: marca.descricao });
		}
		if (num > 0) return res.json({ message: `Marca(s) de veículo ${id} removida(s).` });
		res.status(404).json({ message: `Marca(s) de veículo ${id} não encontrada(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
