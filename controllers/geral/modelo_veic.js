const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const Modelo_Veiculo = require('../../models/geral/modelo_veic');
const Marca_Veiculo = require('../../models/geral/marca_veic');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosModelo = require('./modelo_veic_filtros');

// Parâmetros > Colaboradores > Configurar Permissões > Cadastros > Veículos > 008 - Modelos
const PERMISSAO_NOVO = '008.02';
const PERMISSAO_ALTERAR = '008.03';
const PERMISSAO_EXCLUIR = '008.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Veículos &gt; 008 - Modelos';

// "marca" ordena pelo nome da marca (as telas antigas mandam campo "marca")
const NOME_MARCA = Sequelize.literal('(SELECT ma.DESCRICAO FROM cad_marc ma WHERE ma.CODIGO = cad_mode.MARCA)');
// Veículos que usam o modelo (sem chave estrangeira: o desktop grava 0 para "sem modelo")
const QTD_VEICULOS = Sequelize.literal(filtrosModelo.VEICULOS);
const ORDENACOES = { codigo: 'codigo', descricao: 'descricao', marca: NOME_MARCA, veiculos: QTD_VEICULOS };

// Auditoria (xlog.log_alteracao)
const LOG = { tabela: 'cad_mode', entidade: 'Modelo de veículo', rotulos: { descricao: 'Descrição', marca: 'Marca' }, ignorar: ['qtd_veiculos'] };

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} modelos de veículos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

async function marcasPorCodigo(codigos) {
	const lista = codigos.length ? await Marca_Veiculo.findAll({ where: { codigo: { [Op.in]: codigos } }, raw: true }) : [];
	return new Map(lista.map((m) => [Number(m.codigo), m]));
}

// Modelo como as telas recebem: "marca" é o objeto { codigo, descricao } (ou null) e "marca_id" o código
function paraTela(modelo, marcas) {
	const dados = { ...modelo.get({ plain: true }) };
	dados.marca_id = Number(modelo.getDataValue('marca')) || null;
	dados.marca = marcas.get(dados.marca_id) || null;
	return dados;
}

// Registro no formato do log: a marca pelo nome
async function paraLog(modelo) {
	const marca = await Marca_Veiculo.findOne({ where: { codigo: modelo.getDataValue('marca') }, raw: true });
	return { descricao: modelo.descricao, marca: marca ? `${marca.descricao} (${marca.codigo})` : String(modelo.getDataValue('marca') || '') };
}

async function montarDados(body, criando, codigoAtual = null) {
	const dados = {};
	const problemas = [];

	if (criando || body.descricao !== undefined) {
		dados.descricao = String(body.descricao || '').trim().replace(/\s+/g, ' ');
		if (!dados.descricao) problemas.push('Informe a descrição');
		else if (dados.descricao.length > 50) problemas.push('A descrição deve ter até 50 caracteres');
	}
	// Telas antigas enviavam "marca"; as novas, "marca_id"
	const marcaInformada = body.marca_id !== undefined ? body.marca_id : body.marca;
	if (criando || marcaInformada !== undefined) {
		dados.marca = Number(helper.verificarDecodificarPk(marcaInformada)) || 0;
		if (!dados.marca) problemas.push('Informe a marca');
		else if (!(await Marca_Veiculo.count({ where: { codigo: dados.marca } }))) problemas.push('Marca não encontrada');
	}
	return { dados, problemas, codigoAtual };
}

// Mesmo modelo na mesma marca (sem diferenciar maiúsculas e espaços)
async function repetido(descricao, marca, codigoAtual) {
	const where = { descricao, marca };
	if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
	return (await Modelo_Veiculo.count({ where })) > 0;
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			const busca = [
				{ descricao: { [Op.like]: `%${texto}%` } },
				Sequelize.where(NOME_MARCA, { [Op.like]: `%${texto}%` }),
			];
			if (/^\d+$/.test(texto)) busca.push({ codigo: Number(helper.verificarDecodificarPk(texto)) });
			where.push({ [Op.or]: busca });
		}
		const marca = Number(helper.verificarDecodificarPk(q.marca_id || q.marca || '')) || 0;
		if (marca) where.push({ marca });
		// Filtro avançado (JSON, catálogo em controllers/geral/modelo_veic_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosModelo.campos(), { permitido: await filtrosModelo.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => publico.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		if (q.somente_total === '1') return res.json({ total: await Modelo_Veiculo.count({ where: { [Op.and]: where } }) });
		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosModelo.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];

		let order = [[NOME_MARCA, 'ASC'], ['descricao', 'ASC']];
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) {
				order = [[ORDENACOES[pedida.campo], direcao], ['descricao', 'ASC']];
			} else if (pedida && extras.includes(pedida.campo)) {
				order = [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['descricao', 'ASC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const incluir = [[QTD_VEICULOS, 'qtd_veiculos'], ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])];
		const condicao = { where: { [Op.and]: where }, order, attributes: { include: incluir } };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await Modelo_Veiculo.count({ where: condicao.where });
		const modelos = await Modelo_Veiculo.findAll(condicao);
		const marcas = await marcasPorCodigo([...new Set(modelos.map((m) => Number(m.getDataValue('marca'))).filter(Boolean))]);
		res.json({ success: true, total, data: modelos.map((m) => paraTela(m, marcas)) });
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ success: false, message: erro.message || 'Erro ao consultar modelos de veículos.' });
	}
}

/** GET /modelo_veic/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosModelo.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		const modelo = await Modelo_Veiculo.findOne({
			where: { codigo: helper.verificarDecodificarPk(req.params.id) },
			attributes: { include: [[QTD_VEICULOS, 'qtd_veiculos']] },
		});
		if (!modelo) return res.status(404).json({ message: 'Modelo de veículo não encontrado.' });
		const marcas = await marcasPorCodigo([Number(modelo.getDataValue('marca'))].filter(Boolean));
		res.json(paraTela(modelo, marcas));
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao consultar o modelo de veículo.' });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (008.02)');

	try {
		const { dados, problemas } = await montarDados(req.body || {}, true);
		if (!problemas.length && await repetido(dados.descricao, dados.marca)) problemas.push('Já existe este modelo nesta marca');
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const modelo = await Modelo_Veiculo.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: modelo.get('codigo'), acao: 'I', depois: await paraLog(modelo), descricao: modelo.descricao });
		const marcas = await marcasPorCodigo([dados.marca]);
		res.json(paraTela(modelo, marcas));
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao cadastrar o modelo de veículo.' });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (008.03)');

	const id = req.params.id;
	try {
		const codigo = Number(helper.verificarDecodificarPk(id));
		const modelo = await Modelo_Veiculo.findOne({ where: { codigo } });
		if (!modelo) return res.status(404).json({ message: `Modelo de veículo ${id} não encontrado.` });

		const { dados, problemas } = await montarDados(req.body || {}, false);
		const descricao = dados.descricao !== undefined ? dados.descricao : modelo.descricao;
		const marca = dados.marca !== undefined ? dados.marca : Number(modelo.getDataValue('marca'));
		if (!problemas.length && await repetido(descricao, marca, codigo)) problemas.push('Já existe este modelo nesta marca');
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = await paraLog(modelo);
		await modelo.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: await paraLog(modelo), descricao: modelo.descricao });
		const marcas = await marcasPorCodigo([marca]);
		res.json(paraTela(modelo, marcas));
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao alterar o modelo de veículo.' });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (008.04)');

	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)));

	try {
		// Modelo usado em veículos não pode ser excluído
		const emUso = await publico.query(
			'SELECT MODELO codigo, COUNT(*) qtd FROM cad_veic WHERE MODELO IN (:codigos) GROUP BY MODELO',
			{ replacements: { codigos }, type: QueryTypes.SELECT }
		);
		if (emUso.length) {
			return res.status(409).json({ message: `Modelo em uso não pode ser excluído. ${emUso.map((m) => `Modelo ${m.codigo}: ${m.qtd} veículo(s)`).join('; ')}` });
		}

		const excluidos = await Modelo_Veiculo.findAll({ where: { codigo: { [Op.in]: codigos } } });
		const logs = [];
		for (const modelo of excluidos) logs.push({ codigo: modelo.get('codigo'), antes: await paraLog(modelo), descricao: modelo.descricao });

		const num = await Modelo_Veiculo.destroy({ where: { codigo: { [Op.in]: codigos } } });
		for (const l of logs) {
			await auditoria.registrar(req, { ...LOG, registroId: l.codigo, acao: 'E', antes: l.antes, descricao: l.descricao });
		}
		if (num > 0) return res.json({ message: `Modelo(s) de veículo ${id} removido(s).` });
		res.status(404).json({ message: `Modelo(s) de veículo ${id} não encontrado(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: erro.message || 'Erro ao excluir modelos de veículos.' });
	}
}
