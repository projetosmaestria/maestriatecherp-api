const Sequelize = require('sequelize');
const Op = Sequelize.Op;
const { QueryTypes } = require('sequelize');
const Atividade = require('../../models/parametro/atividade');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosAtividade = require('./atividade_filtros');

/*
 * Cadastros > Clientes > Atividades e profissões (cad_ativ, banco público).
 * O GET não confere permissão: os modais de busca de clientes, fornecedores e dos filtros avançados usam
 * (formato { total, data: [{ codigo, cnae, nome, ativo }] }, parâmetros texto, ativo e ordem).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > 005 - Atividades / Profissões
const PERMISSAO_NOVO = '005.02';
const PERMISSAO_ALTERAR = '005.03';
const PERMISSAO_EXCLUIR = '005.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 005 - Atividades / Profissões';

const PRINCIPAL = bancoEmpresa.banco('principal');
// Profissão sem CNAE: o desktop grava 0000-0/00
const SEM_CNAE = '0000-0/00';

const ORDENACOES = { codigo: 'codigo', nome: 'nome', cnae: 'cnae', ativo: 'ativo', qtd_clientes: Sequelize.literal('qtd_clientes') };
const EXTRAS = () => [[Sequelize.literal(filtrosAtividade.QTD_CLIENTES), 'qtd_clientes']];
// Na leitura de um registro: todos os usos (mostrados na tela e conferidos antes de excluir)
const USOS = () => [
	...EXTRAS(),
	[Sequelize.literal(filtrosAtividade.QTD_FORNECEDORES), 'qtd_fornecedores'],
	[Sequelize.literal(filtrosAtividade.QTD_REGRAS()), 'qtd_regras'],
	[Sequelize.literal(filtrosAtividade.QTD_EMPRESAS()), 'qtd_empresas'],
];

const LOG = {
	tabela: 'cad_ativ',
	entidade: 'Atividade/profissão',
	rotulos: { nome: 'Denominação', cnae: 'CNAE', ativo: 'Situação' },
	ignorar: ['qtd_clientes', 'qtd_fornecedores', 'qtd_regras', 'qtd_empresas'],
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} atividades/profissões.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

function paraLog(atividade) {
	const a = { ...atividade.get({ plain: true }) };
	a.cnae = a.cnae === SEM_CNAE ? '' : a.cnae;
	a.ativo = a.ativo === 'N' ? 'Inativa' : 'Ativa';
	return a;
}

/** CNAE com ou sem pontuação -> "0000-0/00"; vazio = sem CNAE; null = inválido. */
function formatarCnae(valor) {
	const digitos = String(valor ?? '').replace(/\D/g, '');
	if (!digitos || /^0+$/.test(digitos)) return SEM_CNAE;
	if (digitos.length !== 7) return null;
	return `${digitos.slice(0, 4)}-${digitos.slice(4, 5)}/${digitos.slice(5)}`;
}

/** Empresas (filiais) que usam o CNAE (ligadas pelo texto, em principal.empresas). */
async function empresasDoCnae(cnae) {
	if (!cnae || cnae === SEM_CNAE) return [];
	return publico.query(
		`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) nome FROM ${PRINCIPAL}.empresas WHERE CNAE = :cnae ORDER BY FILIAL`,
		{ replacements: { cnae }, type: QueryTypes.SELECT }
	);
}

const listaEmpresas = (empresas) => empresas.map((e) => `${e.filial}${e.nome ? ` - ${e.nome}` : ''}`).join(', ');

async function montarDados(body, codigoAtual = null) {
	const nome = String(body.nome ?? '').trim();
	const cnae = formatarCnae(body.cnae);
	const problemas = [];

	if (!nome) problemas.push('Informe a denominação');
	else if (nome.length > 200) problemas.push('A denominação deve ter até 200 caracteres');
	else {
		const where = [Sequelize.where(Sequelize.fn('LOWER', Sequelize.fn('TRIM', Sequelize.col('NOME'))), nome.toLowerCase())];
		if (codigoAtual) where.push({ codigo: { [Op.ne]: codigoAtual } });
		const outra = await Atividade.findOne({ where: { [Op.and]: where }, attributes: ['codigo'] });
		if (outra) problemas.push(`Já existe uma atividade/profissão com esta denominação (código ${outra.codigo})`);
	}

	if (cnae === null) problemas.push('CNAE inválido: informe os 7 dígitos da subclasse (ex.: 4744-0/99) ou deixe em branco');
	else if (cnae !== SEM_CNAE) {
		const where = { cnae };
		if (codigoAtual) where.codigo = { [Op.ne]: codigoAtual };
		const outra = await Atividade.findOne({ where, attributes: ['codigo', 'nome'] });
		if (outra) problemas.push(`O CNAE ${cnae} já está cadastrado na atividade ${outra.codigo} (${outra.nome})`);
	}

	return { dados: { nome, cnae: cnae || SEM_CNAE, ativo: body.ativo === 'N' ? 'N' : 'S' }, problemas };
}

/** GET /atividade/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosAtividade.catalogo(req, res);

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const where = [];

		const texto = String(q.texto || '').trim();
		if (texto) {
			// CNAE pode ser digitado com ou sem pontuação (ex.: 4744-0/99 ou 4744099)
			const busca = [
				{ nome: { [Op.like]: `%${texto}%` } },
				{ cnae: { [Op.like]: `%${texto}%` } },
				Sequelize.where(Sequelize.fn('REPLACE', Sequelize.fn('REPLACE', Sequelize.col('CNAE'), '-', ''), '/', ''), { [Op.like]: `%${texto.replace(/[^0-9]/g, '') || texto}%` }),
			];
			if (/^\d{1,9}$/.test(texto)) busca.push({ codigo: Number(texto) });
			where.push({ [Op.or]: busca });
		}
		// Modais de busca mandam ativo=S; a listagem escolhe ativas, inativas ou todas
		if (['S', 'N'].includes(q.ativo)) where.push({ ativo: q.ativo });

		// Filtro avançado (JSON, catálogo em ./atividade_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosAtividade.campos(), { permitido: await filtrosAtividade.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => Atividade.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		if (q.somente_total === '1') return res.json({ total: await Atividade.count({ where: { [Op.and]: where } }) });

		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosAtividade.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];

		let order = [['nome', 'ASC']];
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) {
				order = [[ORDENACOES[pedida.campo], direcao], ['codigo', 'ASC']];
			} else if (pedida && extras.includes(pedida.campo)) {
				order = [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['codigo', 'ASC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const condicao = { where: { [Op.and]: where }, order, attributes: { include: [...EXTRAS(), ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])] } };
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		const total = await Atividade.count({ where: condicao.where });
		res.json({ total, data: await Atividade.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.read = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atividade = codigo > 0 ? await Atividade.findOne({ where: { codigo }, attributes: { include: USOS() } }) : null;
		if (!atividade) return res.status(404).json({ message: 'Atividade/profissão não encontrada.' });
		res.json(atividade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (005.02)');
	try {
		const { dados, problemas } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		const atividade = await Atividade.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: atividade.get('codigo'), acao: 'I', depois: paraLog(atividade), descricao: atividade.nome });
		res.json(atividade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (005.03)');
	const id = req.params.id;
	try {
		const codigo = helper.verificarDecodificarPk(id);
		const atividade = await Atividade.findOne({ where: { codigo } });
		if (!atividade) return res.status(404).json({ message: `Atividade/profissão ${id} não encontrada.` });

		const { dados, problemas } = await montarDados(req.body || {}, codigo);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		// CNAE de uma empresa (ligado pelo texto) não pode mudar: a empresa ficaria apontando para um CNAE sem cadastro
		if (dados.cnae !== atividade.cnae) {
			const empresas = await empresasDoCnae(atividade.cnae);
			if (empresas.length) {
				return res.status(409).json({
					message: `O CNAE ${atividade.cnae} não pode ser alterado porque é o CNAE da(s) empresa(s) ${listaEmpresas(empresas)}. Altere primeiro o CNAE da empresa em Parâmetros > Empresas, ou cadastre uma nova atividade com o outro CNAE.`
				});
			}
		}

		const antes = paraLog(atividade);
		await atividade.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: atividade.get('codigo'), acao: 'A', antes, depois: paraLog(atividade), descricao: atividade.nome });
		res.json(atividade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (005.04)');
	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0).filter((c) => c > 0);
	try {
		if (!codigos.length) return res.status(404).json({ message: 'Atividade(s)/profissão(ões) não encontrada(s).' });

		// Tudo ou nada: atividade usada em clientes, fornecedores, regras fiscais ou como CNAE de empresa não é excluída
		const emUso = await publico.query(
			`SELECT a.CODIGO codigo, a.NOME nome, a.CNAE cnae,
			        (SELECT COUNT(*) FROM cli_ativ ca WHERE ca.ATIVIDADE = a.CODIGO) clientes,
			        (SELECT COUNT(*) FROM cad_forn f WHERE f.ATIVIDADE = a.CODIGO) fornecedores,
			        (SELECT COUNT(*) FROM regras_ativ r WHERE r.CNAE = a.CODIGO)
			          + (SELECT COUNT(*) FROM ${PRINCIPAL}.atividades_regra_ibscbs ri WHERE ri.CNAE_ID = a.CODIGO) regras,
			        IF(a.CNAE <> :semCnae AND TRIM(a.CNAE) <> '', (SELECT COUNT(*) FROM ${PRINCIPAL}.empresas e WHERE e.CNAE = a.CNAE), 0) empresas
			   FROM cad_ativ a WHERE a.CODIGO IN (:codigos)
			 HAVING clientes > 0 OR fornecedores > 0 OR regras > 0 OR empresas > 0`,
			{ replacements: { codigos, semCnae: SEM_CNAE }, type: QueryTypes.SELECT }
		);
		if (emUso.length) {
			const descrever = (a) => {
				const usos = [];
				if (a.clientes > 0) usos.push(`${a.clientes} cliente(s)`);
				if (a.fornecedores > 0) usos.push(`${a.fornecedores} fornecedor(es)`);
				if (a.regras > 0) usos.push(`${a.regras} regra(s) fiscal(is)`);
				if (a.empresas > 0) usos.push(`CNAE de ${a.empresas} empresa(s)`);
				return `${a.codigo} - ${a.nome} (${usos.join(', ')})`;
			};
			return res.status(409).json({
				message: `Nenhuma atividade foi excluída. Em uso: ${emUso.map(descrever).join('; ')}. Desmarque ${emUso.length === 1 ? 'esta atividade' : 'estas atividades'} e exclua as demais, ou inative o cadastro.`,
				em_uso: emUso,
			});
		}

		const excluidas = await Atividade.findAll({ where: { codigo: { [Op.in]: codigos } } });
		if (!excluidas.length) return res.status(404).json({ message: `Atividade(s)/profissão(ões) ${id} não encontrada(s).` });
		const logs = excluidas.map((a) => ({ codigo: a.get('codigo'), antes: paraLog(a), nome: a.nome }));
		await Atividade.destroy({ where: { codigo: { [Op.in]: excluidas.map((a) => a.get('codigo')) } } });
		for (const l of logs) await auditoria.registrar(req, { ...LOG, registroId: l.codigo, acao: 'E', antes: l.antes, descricao: l.nome });
		res.json({ message: `${excluidas.length} atividade(s)/profissão(ões) removida(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
