const { Op, QueryTypes } = require('sequelize');
const Sequelize = require('sequelize');
const Seguradora = require('../../models/vendas/seguradora');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const documentos = require('../../utils/documentos');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/vendas/seguradora_filtros');

/*
 * Cadastros > Seguradoras (SAX desktop: VENDAS/forms_consulta/uFrmConsultaSeguradora.pas e
 * entidades/uSeguradora.pas): regras do cadastro, sem HTTP.
 *   - nome obrigatório, como digitado (maiúsculas e minúsculas), até 100 caracteres, sem repetir (sem diferenciar
 *     maiúsculas); apólice e averbação são códigos da seguradora e ficam em maiúsculas;
 *   - CNPJ da seguradora e CPF/CNPJ do responsável opcionais; se informados, válidos e gravados formatados
 *     (o CNPJ aceita o formato alfanumérico);
 *   - apólice até 20 e averbação até 50 caracteres; data de cadastro gravada na inclusão;
 *   - seguradora usada em MDF-e não é excluída (o desktop tentava, a chave estrangeira barrava e o erro
 *     era engolido sem aviso);
 *   - banco sem a tabela seguradora responde com aviso claro, sem criar a tabela.
 * As regras quebradas viram ErroSeguradora com o tipo do problema.
 */

const TAMANHOS = { nome: 100, nome_responsavel: 100, numero_apolice: 20, numero_averbacao: 50 };

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'sem_tabela'. */
class ErroSeguradora extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SEM_TABELA = 'O banco desta empresa não tem o cadastro de seguradoras. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const ORDENACOES = ['codigo', 'nome', 'nome_responsavel', 'numero_apolice', 'numero_averbacao', 'cpf_responsavel', 'data_cadastro'];

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Tabelas que mudam entre versões do banco (lidas uma vez por empresa)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (!cache.pronta) {
		const [seguradora, mdfe] = await Promise.all([
			consultar("SHOW TABLES LIKE 'seguradora'"),
			consultar("SHOW TABLES LIKE 'mdfe_seguros'"),
		]);
		cache.seguradora = seguradora.length > 0;
		cache.mdfe = mdfe.length > 0;
		cache.pronta = true;
	}
	if (!cache.seguradora) throw new ErroSeguradora('sem_tabela', SEM_TABELA);
	return cache;
}

/**
 * Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco.
 * Documentos vazios ficam vazios; preenchidos precisam ser válidos e são gravados formatados.
 */
function lerDados(corpo) {
	const texto = (campo) => String(corpo[campo] ?? '').trim();
	const textoMaiusculo = (campo) => texto(campo).toUpperCase();
	const dados = {
		nome: texto('nome'),
		nome_responsavel: texto('nome_responsavel'),
		numero_apolice: textoMaiusculo('numero_apolice'),
		numero_averbacao: textoMaiusculo('numero_averbacao'),
		cnpj: documentos.limpar(corpo.cnpj),
		cpf_responsavel: documentos.limpar(corpo.cpf_responsavel),
	};
	const problemas = [];
	if (!dados.nome) problemas.push('Informe o nome da seguradora.');
	const ROTULOS = { nome: 'O nome', nome_responsavel: 'O nome do responsável', numero_apolice: 'O número da apólice', numero_averbacao: 'O número da averbação' };
	for (const [campo, tamanho] of Object.entries(TAMANHOS)) {
		if (dados[campo].length > tamanho) problemas.push(`${ROTULOS[campo]} deve ter até ${tamanho} caracteres.`);
	}
	if (dados.cnpj && !documentos.cnpjValido(dados.cnpj)) problemas.push('CNPJ da seguradora inválido.');
	if (dados.cpf_responsavel && !documentos.valido(dados.cpf_responsavel)) problemas.push('CPF/CNPJ do responsável inválido.');
	dados.cnpj = documentos.formatar(dados.cnpj);
	dados.cpf_responsavel = documentos.formatar(dados.cpf_responsavel);
	return { dados, problemas };
}

/** Valida tudo e devolve os dados para gravar, ou lança ErroSeguradora('invalido') com a lista completa. */
async function validar(corpo, codigoAtual = null) {
	await estrutura();
	const { dados, problemas } = lerDados(corpo || {});
	if (dados.nome && !problemas.length) {
		const [repetida] = await consultar('SELECT ID codigo FROM seguradora WHERE UPPER(TRIM(NOME)) = UPPER(:nome) AND ID <> :codigo LIMIT 1',
			{ nome: dados.nome, codigo: codigoAtual || 0 });
		if (repetida) problemas.push(`Já existe a seguradora "${dados.nome}" (código ${helper.verificarCodificarPk(repetida.codigo)}).`);
	}
	if (problemas.length) throw new ErroSeguradora('invalido', problemas.join(' '), { erros: problemas });
	return dados;
}

/** Registro no formato da tela e do log (código codificado, data ISO). */
async function ler(codigo) {
	await estrutura();
	const [linha] = await consultar(`SELECT ID codigo, NOME nome, IFNULL(CNPJ, '') cnpj, IFNULL(NOME_RESPONSAVEL, '') nome_responsavel,
		IFNULL(CPF_RESPONSAVEL, '') cpf_responsavel, IFNULL(NUMERO_APOLICE, '') numero_apolice, IFNULL(NUMERO_AVERBACAO, '') numero_averbacao,
		IF(DATA_CADASTRO > '1900-01-01', DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d'), '') data_cadastro
		FROM seguradora WHERE ID = :codigo`, { codigo });
	return linha ? { ...linha, codigo: helper.verificarCodificarPk(linha.codigo) } : null;
}

async function lerOuFalhar(codigo) {
	const seguradora = await ler(codigo);
	if (!seguradora) throw new ErroSeguradora('nao_encontrado', `Seguradora ${codigo} não encontrada.`);
	return seguradora;
}

/** Listagem: busca (palavras no nome, CNPJ, responsável ou CPF, ou o código), filtro avançado, colunas, ordem e página. */
async function listar(q, { permitido }) {
	const { mdfe } = await estrutura();
	const where = [];
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (palavras.length) {
		// Como o desktop: nome, CNPJ, responsável e CPF do responsável (todas as palavras); ou o código
		const campos = ['nome', 'cnpj', 'nome_responsavel', 'cpf_responsavel'];
		const busca = [{ [Op.and]: palavras.map((p) => ({ [Op.or]: campos.map((c) => ({ [c]: { [Op.like]: `%${p}%` } })) })) }];
		if (palavras.length === 1 && /^\d+$/.test(palavras[0])) busca.push({ codigo: codigoReal(palavras[0]) });
		where.push({ [Op.or]: busca });
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => principal.escape(v))) });
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroSeguradora('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = { [Op.and]: where };
	if (q.somente_total === '1') return { total: await Seguradora.count({ where: condicao }) };

	const catalogo = filtros.colunas();
	if (!mdfe) catalogo.mdfes.sql = '0';
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const consulta = {
		where: condicao,
		order: ordenacao(q.ordem, extras),
		attributes: { include: extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]) },
	};
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	if (limite > 0) {
		consulta.limit = limite;
		consulta.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	}
	const [total, data] = await Promise.all([Seguradora.count({ where: condicao }), Seguradora.findAll(consulta)]);
	return { total, data };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES.includes(pedida.campo)) return [[pedida.campo, direcao], ['codigo', 'ASC']];
		if (pedida && extras.includes(pedida.campo)) return [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['nome', 'ASC']];
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return [['nome', 'ASC'], ['codigo', 'ASC']];
}

async function incluir(corpo) {
	const dados = await validar(corpo);
	const seguradora = await Seguradora.create({ ...dados, data_cadastro: hoje() });
	return ler(codigoReal(seguradora.codigo));
}

/** Devolve { antes, depois } para o log. A data de cadastro não muda. */
async function alterar(id, corpo) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo);
	const dados = await validar(corpo, codigo);
	await Seguradora.update(dados, { where: { codigo } });
	return { antes, depois: await ler(codigo) };
}

/** MDF-e de cada seguradora: Map código -> quantidade (banco sem mdfe_seguros não tem uso). */
async function usos(codigos) {
	const { mdfe } = await estrutura();
	if (!mdfe) return new Map();
	const linhas = await consultar(`SELECT ID_SEGURADORA codigo, COUNT(DISTINCT CODIGO_MDFE) qtd FROM mdfe_seguros
		WHERE ID_SEGURADORA IN (:codigos) GROUP BY ID_SEGURADORA`, { codigos });
	return new Map(linhas.map((l) => [Number(l.codigo), Number(l.qtd)]));
}

/**
 * Exclui as seguradoras informadas, tudo ou nada: se alguma não existir ou estiver em MDF-e, nenhuma é
 * excluída. Devolve os registros excluídos (para o log).
 */
async function excluir(ids) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroSeguradora('invalido', 'Informe as seguradoras a excluir.');

	const registros = (await Promise.all(codigos.map(ler))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => codigoReal(r.codigo)));
	const faltando = codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroSeguradora('nao_encontrado', `Seguradora(s) não encontrada(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, nome: r.nome, usos: [`${emUso.get(codigoReal(r.codigo)).toLocaleString('pt-BR')} MDF-e`] }));
		const lista = bloqueados.map((b) => `${b.nome} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroSeguradora('em_uso', `Nenhuma seguradora foi excluída. Em uso: ${lista}.`, { bloqueados });
	}

	try {
		await Seguradora.destroy({ where: { codigo: { [Op.in]: codigos } } });
	} catch (erro) {
		// Referência que a conferência não cobre (outra tabela com chave estrangeira): avisa em vez de 500
		if (['ER_ROW_IS_REFERENCED_2', 'ER_ROW_IS_REFERENCED'].includes(codigoDoErro(erro))) {
			throw new ErroSeguradora('em_uso', 'Nenhuma seguradora foi excluída: ela ainda é usada em outro cadastro.');
		}
		throw erro;
	}
	return registros;
}

module.exports = { ErroSeguradora, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir };
